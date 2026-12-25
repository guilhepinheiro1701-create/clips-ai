/**
 * Job lifecycle.
 *
 * Progress reported to the UI is computed from persisted step state — never
 * from a timer. If the worker dies mid-step, the progress bar stops where the
 * work actually stopped, and the job is reclaimed by the next worker whose
 * heartbeat check finds it stale.
 *
 * Duplicate protection is enforced at the database level via a unique
 * `dedupeKey`, so two rapid clicks cannot start two pipelines for one project.
 */
import 'server-only';
import { JobStatus, JobStepStatus, JobType, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { AppError, errors } from '@/lib/errors';
import { PIPELINE_STEPS, STEP_STAGE, VOD_EDIT_STEPS, VOD_PIPELINE_STEPS, type JobStage, type PipelineStepKey } from '@/types';
import { clamp, round } from '@/lib/utils';

export const JOB_TERMINAL_STATUSES: JobStatus[] = [
  JobStatus.COMPLETED,
  JobStatus.FAILED,
  JobStatus.CANCELLED,
];

/** One in-flight processing job per project — enforced by a unique index. */
export function processingDedupeKey(projectId: string): string {
  return `video-processing:${projectId}`;
}

export function renderDedupeKey(clipId: string, aspectRatio: string): string {
  return `render:${clipId}:${aspectRatio}`;
}

export interface CreateJobInput {
  projectId: string;
  type?: JobType;
  payload?: Prisma.InputJsonValue;
  maxAttempts?: number;
  /** A live-stream VOD: the chat, scan and download steps go first. */
  vod?: boolean;
}

export function vodEditDedupeKey(projectId: string): string {
  return `vod-edit:${projectId}`;
}

export type VodEditPayload =
  | { kind: 'extend'; clipId: string; before: number; after: number }
  | { kind: 'clipAt'; vodTime: number; momentId: string | null };

/**
 * Queue a VOD edit: one at a time per project, like processing. A second
 * request while one runs gets the running one back.
 */
export async function createVodEditJob(projectId: string, payload: VodEditPayload) {
  const dedupeKey = vodEditDedupeKey(projectId);
  const existing = await prisma.job.findUnique({ where: { dedupeKey } });
  if (existing) {
    if (!JOB_TERMINAL_STATUSES.includes(existing.status)) return { job: existing, created: false };
    await prisma.job.update({ where: { id: existing.id }, data: { dedupeKey: null } });
  }
  try {
    const job = await prisma.job.create({
      data: {
        projectId,
        type: JobType.VOD_EDIT,
        status: JobStatus.PENDING,
        stage: 'PENDING',
        payload: payload as unknown as Prisma.InputJsonValue,
        maxAttempts: 2,
        dedupeKey,
        steps: {
          create: VOD_EDIT_STEPS.map((step, index) => ({
            key: step.key,
            label: step.label,
            index,
            weight: step.weight,
            status: JobStepStatus.PENDING,
          })),
        },
      },
    });
    return { job, created: true };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const winner = await prisma.job.findUnique({ where: { dedupeKey } });
      if (winner) return { job: winner, created: false };
    }
    throw err;
  }
}

/**
 * Create the processing job and its steps atomically.
 * If a live job already exists for the project, it is returned instead of a
 * second one being created — the caller can treat that as success.
 */
export async function createProcessingJob(input: CreateJobInput) {
  const dedupeKey = processingDedupeKey(input.projectId);

  const existing = await prisma.job.findUnique({ where: { dedupeKey } });
  if (existing) {
    if (!JOB_TERMINAL_STATUSES.includes(existing.status)) {
      return { job: existing, created: false };
    }
    // The previous run finished; clear the key so a fresh run can take it.
    await prisma.job.update({ where: { id: existing.id }, data: { dedupeKey: null } });
  }

  try {
    const job = await prisma.job.create({
      data: {
        projectId: input.projectId,
        type: input.type ?? JobType.VIDEO_PROCESSING,
        status: JobStatus.PENDING,
        stage: 'PENDING',
        payload: input.payload,
        maxAttempts: input.maxAttempts ?? 3,
        dedupeKey,
        steps: {
          create: [...(input.vod ? VOD_PIPELINE_STEPS : []), ...PIPELINE_STEPS].map((step, index) => ({
            key: step.key,
            label: step.label,
            index,
            weight: step.weight,
            status: JobStepStatus.PENDING,
          })),
        },
      },
      include: { steps: { orderBy: { index: 'asc' } } },
    });
    return { job, created: true };
  } catch (err) {
    // Lost a race with a concurrent create — return the winner.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const winner = await prisma.job.findUnique({ where: { dedupeKey } });
      if (winner) return { job: winner, created: false };
    }
    throw err;
  }
}

/**
 * Claim the next runnable job.
 *
 * `FOR UPDATE SKIP LOCKED` is what makes multiple workers safe: each one takes
 * a different row instead of colliding on the same job.
 */
export async function claimNextJob(workerId: string): Promise<string | null> {
  const staleBefore = new Date(Date.now() - env.JOB_STALE_MS);

  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    UPDATE "Job"
    SET "status" = ${JobStatus.RUNNING}::"JobStatus",
        "lockedBy" = ${workerId},
        "lockedAt" = NOW(),
        "heartbeatAt" = NOW(),
        "startedAt" = COALESCE("startedAt", NOW()),
        "attempts" = "attempts" + 1,
        "updatedAt" = NOW()
    WHERE "id" = (
      SELECT "id" FROM "Job"
      WHERE (
        "status" = ${JobStatus.PENDING}::"JobStatus"
        OR (
          "status" = ${JobStatus.RUNNING}::"JobStatus"
          AND ("heartbeatAt" IS NULL OR "heartbeatAt" < ${staleBefore})
        )
      )
      AND "cancelRequested" = false
      AND "attempts" < "maxAttempts"
      ORDER BY "createdAt" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id"
  `);

  return rows[0]?.id ?? null;
}

export async function claimNextRenderJob(workerId: string): Promise<string | null> {
  const staleBefore = new Date(Date.now() - env.JOB_STALE_MS);

  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    UPDATE "RenderJob"
    SET "status" = ${JobStatus.RUNNING}::"JobStatus",
        "lockedBy" = ${workerId},
        "lockedAt" = NOW(),
        "heartbeatAt" = NOW(),
        "startedAt" = COALESCE("startedAt", NOW()),
        "attempts" = "attempts" + 1,
        "updatedAt" = NOW()
    WHERE "id" = (
      SELECT "id" FROM "RenderJob"
      WHERE (
        "status" = ${JobStatus.PENDING}::"JobStatus"
        OR (
          "status" = ${JobStatus.RUNNING}::"JobStatus"
          AND ("heartbeatAt" IS NULL OR "heartbeatAt" < ${staleBefore})
        )
      )
      AND "cancelRequested" = false
      AND "attempts" < "maxAttempts"
      ORDER BY "createdAt" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id"
  `);

  return rows[0]?.id ?? null;
}

/** Whether a render could be claimed now. */
export async function rendersWaiting(): Promise<boolean> {
  const row = await prisma.renderJob.findFirst({
    where: { status: JobStatus.PENDING, cancelRequested: false, attempts: { lt: prisma.renderJob.fields.maxAttempts } },
    select: { id: true },
  });
  return row !== null;
}

export async function heartbeat(jobId: string, type: 'job' | 'render' = 'job'): Promise<boolean> {
  if (type === 'render') {
    const row = await prisma.renderJob.update({
      where: { id: jobId },
      data: { heartbeatAt: new Date() },
      select: { cancelRequested: true },
    });
    return !row.cancelRequested;
  }
  const row = await prisma.job.update({
    where: { id: jobId },
    data: { heartbeatAt: new Date() },
    select: { cancelRequested: true },
  });
  return !row.cancelRequested;
}

/** Cheap read used by the worker's cancel poll. */
export async function isCancelRequested(
  jobId: string,
  type: 'job' | 'render' = 'job',
): Promise<boolean> {
  if (type === 'render') {
    const row = await prisma.renderJob.findUnique({
      where: { id: jobId },
      select: { cancelRequested: true },
    });
    return row?.cancelRequested ?? false;
  }
  const row = await prisma.job.findUnique({ where: { id: jobId }, select: { cancelRequested: true } });
  return row?.cancelRequested ?? false;
}

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

/**
 * Weighted progress across all steps.
 * A completed step contributes its full weight; a running step contributes its
 * own reported fraction. This is the only place job progress is computed.
 */
export function computeProgress(
  steps: Array<{ status: JobStepStatus; progress: number; weight: number }>,
): number {
  const totalWeight = steps.reduce((sum, s) => sum + (s.weight || 1), 0);
  if (!totalWeight) return 0;

  let done = 0;
  for (const step of steps) {
    const weight = step.weight || 1;
    if (step.status === JobStepStatus.COMPLETED || step.status === JobStepStatus.SKIPPED) {
      done += weight;
    } else if (step.status === JobStepStatus.RUNNING) {
      done += weight * clamp(step.progress, 0, 1);
    }
  }
  return round(clamp((done / totalWeight) * 100, 0, 100), 2);
}

export async function refreshJobProgress(jobId: string): Promise<number> {
  const steps = await prisma.jobStep.findMany({
    where: { jobId },
    select: { status: true, progress: true, weight: true },
  });
  const progress = computeProgress(steps);
  await prisma.job.update({ where: { id: jobId }, data: { progress } });
  return progress;
}

// ---------------------------------------------------------------------------
// Step transitions
// ---------------------------------------------------------------------------

export async function startStep(jobId: string, key: PipelineStepKey) {
  const stage: JobStage = STEP_STAGE[key];
  await prisma.$transaction([
    prisma.jobStep.update({
      where: { jobId_key: { jobId, key } },
      data: { status: JobStepStatus.RUNNING, progress: 0, startedAt: new Date(), attempts: { increment: 1 } },
    }),
    prisma.job.update({ where: { id: jobId }, data: { stage, heartbeatAt: new Date() } }),
  ]);
  await refreshJobProgress(jobId);
}

/** Report progress inside a step. Throttled by the caller, not here. */
export async function updateStepProgress(jobId: string, key: PipelineStepKey, fraction: number) {
  await prisma.jobStep.update({
    where: { jobId_key: { jobId, key } },
    data: { progress: clamp(fraction, 0, 1), status: JobStepStatus.RUNNING },
  });
  await refreshJobProgress(jobId);
}

export async function completeStep(jobId: string, key: PipelineStepKey) {
  await prisma.jobStep.update({
    where: { jobId_key: { jobId, key } },
    data: { status: JobStepStatus.COMPLETED, progress: 1, finishedAt: new Date() },
  });
  await refreshJobProgress(jobId);
}

export async function skipStep(jobId: string, key: PipelineStepKey, reason: string) {
  await prisma.jobStep.update({
    where: { jobId_key: { jobId, key } },
    data: { status: JobStepStatus.SKIPPED, progress: 1, finishedAt: new Date(), errorMessage: reason },
  });
  await logJob(jobId, 'warn', reason, key);
  await refreshJobProgress(jobId);
}

export async function failStep(jobId: string, key: PipelineStepKey, message: string) {
  await prisma.jobStep.update({
    where: { jobId_key: { jobId, key } },
    data: { status: JobStepStatus.FAILED, finishedAt: new Date(), errorMessage: message.slice(0, 1000) },
  });
  await refreshJobProgress(jobId);
}

// ---------------------------------------------------------------------------
// Job transitions
// ---------------------------------------------------------------------------

export async function completeJob(jobId: string, result?: Prisma.InputJsonValue) {
  await prisma.job.update({
    where: { id: jobId },
    data: {
      status: JobStatus.COMPLETED,
      stage: 'COMPLETED',
      progress: 100,
      finishedAt: new Date(),
      errorMessage: null,
      errorCode: null,
      result,
      lockedBy: null,
      // Free the dedupe key so the project can be reprocessed later.
      dedupeKey: null,
    },
  });
}

export async function failJob(jobId: string, error: AppError, finalAttempt: boolean) {
  await prisma.job.update({
    where: { id: jobId },
    data: {
      status: finalAttempt ? JobStatus.FAILED : JobStatus.PENDING,
      stage: finalAttempt ? 'FAILED' : undefined,
      errorMessage: error.message.slice(0, 1000),
      errorCode: error.code,
      finishedAt: finalAttempt ? new Date() : null,
      lockedBy: null,
      lockedAt: null,
      heartbeatAt: null,
      dedupeKey: finalAttempt ? null : undefined,
    },
  });
}

export async function cancelJob(jobId: string) {
  await prisma.job.update({
    where: { id: jobId },
    data: {
      status: JobStatus.CANCELLED,
      stage: 'CANCELLED',
      cancelRequested: true,
      finishedAt: new Date(),
      lockedBy: null,
      dedupeKey: null,
    },
  });
  await prisma.jobStep.updateMany({
    where: { jobId, status: { in: [JobStepStatus.PENDING, JobStepStatus.RUNNING] } },
    data: { status: JobStepStatus.CANCELLED, finishedAt: new Date() },
  });
}

/** Ask a running job to stop. The worker notices on its next checkpoint. */
export async function requestCancel(jobId: string) {
  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) throw errors.notFound('Job');
  if (JOB_TERMINAL_STATUSES.includes(job.status)) {
    throw errors.conflict('That job has already finished.');
  }

  await prisma.job.update({ where: { id: jobId }, data: { cancelRequested: true } });

  // A job that never started can be cancelled outright — nobody is holding it.
  if (job.status === JobStatus.PENDING) await cancelJob(jobId);
}

/**
 * Close what no worker will ever take: work whose process died on its last
 * attempt, or after its cancel was asked for. Claiming skips both, so without
 * this the project or clip stays "processing" for good.
 */
export async function closeLostWork(): Promise<{ jobs: number; renders: number }> {
  const stale = { lt: new Date(Date.now() - env.JOB_STALE_MS) };
  const held = { OR: [{ status: JobStatus.PENDING }, { status: JobStatus.RUNNING, OR: [{ heartbeatAt: null }, { heartbeatAt: stale }] }] };
  const lost = (row: { cancelRequested: boolean; attempts: number; maxAttempts: number }) => row.cancelRequested || row.attempts >= row.maxAttempts;
  const why = new AppError('internal_error', 'ClipForge restarted during this work too many times. Try again.');

  const jobs = (await prisma.job.findMany({ where: held })).filter(lost);
  for (const job of jobs) {
    if (job.cancelRequested) await cancelJob(job.id);
    else await failJob(job.id, why, true);
    // More of a stream for one clip leaves the project as it was.
    if (job.type !== JobType.VOD_EDIT) {
      await prisma.project
        .update({ where: { id: job.projectId }, data: job.cancelRequested ? { status: 'DRAFT' } : { status: 'FAILED', errorMessage: why.message } })
        .catch(() => {});
    }
  }

  const renders = (await prisma.renderJob.findMany({ where: held })).filter(lost);
  for (const r of renders) {
    await prisma.renderJob.update({
      where: { id: r.id },
      data: { status: r.cancelRequested ? JobStatus.CANCELLED : JobStatus.FAILED, errorMessage: r.cancelRequested ? null : why.message, finishedAt: new Date(), lockedBy: null, dedupeKey: null },
    });
    await prisma.clip.update({ where: { id: r.clipId }, data: r.cancelRequested ? { status: 'READY' } : { status: 'FAILED', errorMessage: why.message } }).catch(() => {});
  }
  return { jobs: jobs.length, renders: renders.length };
}

/** Put a failed job back in the queue with a clean slate for failed steps. */
export async function retryJob(jobId: string) {
  const job = await prisma.job.findUnique({ where: { id: jobId }, include: { steps: true } });
  if (!job) throw errors.notFound('Job');
  if (job.status === JobStatus.RUNNING) {
    throw errors.conflict('That job is already running.');
  }

  const dedupeKey = job.type === JobType.VIDEO_PROCESSING ? processingDedupeKey(job.projectId) : null;
  const live = dedupeKey && (await prisma.job.findUnique({ where: { dedupeKey }, select: { id: true } }));
  if (live && live.id !== jobId) throw errors.conflict('That project is already being processed.');

  await prisma.$transaction([
    // Completed steps are kept: a retry resumes rather than restarting.
    prisma.jobStep.updateMany({
      where: { jobId, status: { in: [JobStepStatus.FAILED, JobStepStatus.CANCELLED] } },
      data: { status: JobStepStatus.PENDING, progress: 0, errorMessage: null, startedAt: null, finishedAt: null },
    }),
    prisma.job.update({
      where: { id: jobId },
      data: {
        status: JobStatus.PENDING,
        stage: 'PENDING',
        cancelRequested: false,
        errorMessage: null,
        errorCode: null,
        finishedAt: null,
        lockedBy: null,
        lockedAt: null,
        heartbeatAt: null,
        attempts: 0,
        dedupeKey,
      },
    }),
  ]);

  await refreshJobProgress(jobId);
}

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

export async function logJob(
  jobId: string,
  level: 'info' | 'warn' | 'error' | 'debug',
  message: string,
  stepKey?: string,
  meta?: Prisma.InputJsonValue,
) {
  await prisma.jobLog
    .create({ data: { jobId, level, message: message.slice(0, 2000), stepKey, meta } })
    .catch(() => {
      // A log write must never take down the job it is describing.
    });
}

/** Trim log history so a long-running project cannot grow unbounded. */
export async function pruneJobLogs(jobId: string, keep = 500) {
  const total = await prisma.jobLog.count({ where: { jobId } });
  if (total <= keep) return;
  const cutoff = await prisma.jobLog.findMany({
    where: { jobId },
    orderBy: { createdAt: 'desc' },
    skip: keep,
    take: 1,
    select: { createdAt: true },
  });
  if (cutoff[0]) {
    await prisma.jobLog.deleteMany({ where: { jobId, createdAt: { lt: cutoff[0].createdAt } } });
  }
}
