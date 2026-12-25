/**
 * The worker loop.
 *
 * Polls both queues, claims work with `FOR UPDATE SKIP LOCKED`, and runs it
 * with a heartbeat so a crashed worker's job is reclaimed rather than stuck.
 *
 * It runs inside the Next.js server process by default (WORKER_MODE=inline),
 * which makes the app work with a single `npm run dev`. Setting
 * WORKER_MODE=external and running `npm run worker` moves it to its own
 * process — the same code, just a different host.
 */
import { randomUUID } from 'node:crypto';
import { ClipStatus, JobStatus, JobType, NotificationLevel, ProjectStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { AppError, toAppError } from '@/lib/errors';
import { inPortuguese } from '@/lib/errors-pt';
import {
  cancelJob,
  claimNextJob,
  claimNextRenderJob,
  closeLostWork,
  completeJob,
  failJob,
  failStep,
  heartbeat,
  isCancelRequested,
  logJob,
  pruneJobLogs,
  rendersWaiting,
} from '@/services/jobs';
import { renderingService } from '@/services/rendering';
import { notificationService } from '@/services/notifications';
import { usageService } from '@/services/usage';
import { videoService } from '@/services/video';
import { LocalStorage } from '@/storage';
import { JobCancelledError, runPipeline } from './pipeline';
import { newAiMeter, withAiMeter, type AiMeter } from '@/ai/meter';
import { describeTiming, jobTiming } from '@/services/timing';
import { failingStep, runVodEdit } from './vod-edit';
import { CommandCancelledError } from '@/video/process';
import { sleep } from '@/lib/utils';
import type { RenderSpec } from '@/types';

/**
 * How often a running job writes its heartbeat. This only has to beat
 * JOB_STALE_MS, so it stays infrequent — every tick is a database write.
 */
const HEARTBEAT_INTERVAL_MS = 15_000;

/**
 * How often a running job checks whether the user pressed Cancel.
 *
 * This is deliberately much shorter than the heartbeat: cancellation is a
 * button press and has to feel immediate, whereas the heartbeat exists only to
 * stop another worker reclaiming live work. Checking is a cheap indexed read;
 * writing is not, so the two run at different rates.
 */
const CANCEL_POLL_MS = 2_000;

export interface WorkerHandle {
  id: string;
  stop: () => Promise<void>;
  running: () => boolean;
}

/**
 * Keep a job's heartbeat fresh while it runs, and abort it as soon as the user
 * requests cancellation. Returns a stop function.
 */
function startHeartbeat(
  jobId: string,
  type: 'job' | 'render',
  controller: AbortController,
): () => void {
  let sinceHeartbeat = 0;

  const timer = setInterval(async () => {
    if (controller.signal.aborted) return;
    sinceHeartbeat += CANCEL_POLL_MS;

    try {
      // Cheap read every tick so Cancel lands within a couple of seconds.
      const cancelled = await isCancelRequested(jobId, type);
      if (cancelled) {
        controller.abort();
        return;
      }

      // The expensive write only when the staleness window needs refreshing.
      if (sinceHeartbeat >= HEARTBEAT_INTERVAL_MS) {
        sinceHeartbeat = 0;
        await heartbeat(jobId, type);
      }
    } catch {
      // A transient database error must not kill the running job; the next
      // tick retries, and the staleness window is far longer than this interval.
    }
  }, CANCEL_POLL_MS);

  timer.unref?.();
  return () => clearInterval(timer);
}

async function runProcessingJob(jobId: string, stepAside?: (meter: AiMeter, signal: AbortSignal) => Promise<void>): Promise<void> {
  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) return;

  const controller = new AbortController();
  const stopHeartbeat = startHeartbeat(jobId, 'job', controller);

  const checkCancelled = async () => {
    if (controller.signal.aborted) throw new JobCancelledError();
    const row = await prisma.job.findUnique({ where: { id: jobId }, select: { cancelRequested: true } });
    if (row?.cancelRequested) {
      controller.abort();
      throw new JobCancelledError();
    }
  };

  // Fetching more of a stream for one clip: its own short job, and a failure
  // there leaves the project as it was.
  if (job.type === JobType.VOD_EDIT) {
    try {
      const result = await runVodEdit({ jobId, projectId: job.projectId, signal: controller.signal, checkCancelled });
      await completeJob(jobId, result as unknown as object);
      const project = await prisma.project.findUnique({ where: { id: job.projectId }, select: { userId: true, name: true } });
      if (project) {
        await notificationService.notify({
          userId: project.userId,
          kind: 'project',
          data: { clipTitle: project.name, clipId: result.clipId },
          level: NotificationLevel.SUCCESS,
          title: result.kind === 'extend' ? 'Clipe ampliado' : 'Clipe novo da live',
          body: `${project.name}${result.fetched ? ': a parte extra da live foi baixada.' : ''}`,
          href: `/clips/${result.clipId}`,
        });
      }
    } catch (err) {
      if (err instanceof JobCancelledError || err instanceof CommandCancelledError || controller.signal.aborted) {
        await cancelJob(jobId);
        await logJob(jobId, 'warn', 'Cancelled.');
        return;
      }
      const appError = toAppError(err);
      const finalAttempt = job.attempts >= job.maxAttempts || !appError.retryable;
      await failStep(jobId, await failingStep(jobId), appError.message).catch(() => {});
      await failJob(jobId, appError, finalAttempt);
      await logJob(jobId, 'error', `${finalAttempt ? 'Failed' : 'Attempt failed, retrying'}: ${appError.message}`);
    } finally {
      stopHeartbeat();
      await pruneJobLogs(jobId).catch(() => {});
    }
    return;
  }

  // Every AI call beneath this job is counted here (src/ai/meter.ts).
  const meter = newAiMeter();
  if (stepAside) meter.gate = () => stepAside(meter, controller.signal);
  const attemptStarted = Date.now();
  const logTiming = async () => {
    try {
      const steps = await prisma.jobStep.findMany({ where: { jobId }, select: { key: true, label: true, startedAt: true, finishedAt: true } });
      // Only this attempt's steps: a resumed run skips (and does not re-time) finished ones.
      const mine = steps.filter((st) => st.startedAt && st.startedAt.getTime() >= attemptStarted - 1000);
      const timing = jobTiming(mine, meter, Date.now() - attemptStarted);
      await logJob(jobId, 'info', describeTiming(timing));
      return timing;
    } catch {
      return null;
    }
  };

  try {
    await logJob(jobId, 'info', `Worker picked up the job (attempt ${job.attempts}).`);

    const result = await withAiMeter(meter, () =>
      runPipeline({
        jobId,
        projectId: job.projectId,
        signal: controller.signal,
        checkCancelled,
      }),
    );

    const timing = await logTiming();
    await completeJob(jobId, { ...result, timing } as unknown as object);
    await logJob(jobId, 'info', `Pipeline completed: ${result.clipsCreated} clips generated.`);
  } catch (err) {
    if (!(err instanceof JobCancelledError || err instanceof CommandCancelledError)) await logTiming();
    if (err instanceof JobCancelledError || err instanceof CommandCancelledError) {
      await cancelJob(jobId);
      await prisma.project
        .update({ where: { id: job.projectId }, data: { status: ProjectStatus.DRAFT } })
        .catch(() => {});
      await logJob(jobId, 'warn', 'Job cancelled by the user.');
      return;
    }

    const appError = toAppError(err);
    const finalAttempt = job.attempts >= job.maxAttempts || !appError.retryable;

    await failJob(jobId, appError, finalAttempt);
    await logJob(
      jobId,
      'error',
      finalAttempt
        ? `Job failed permanently: ${appError.message}`
        : `Attempt ${job.attempts} failed (${appError.message}). Retrying.`,
    );

    if (finalAttempt) {
      const project = await prisma.project.findUnique({
        where: { id: job.projectId },
        include: { video: true },
      });

      await prisma.project
        .update({
          where: { id: job.projectId },
          data: { status: ProjectStatus.FAILED, errorMessage: appError.message.slice(0, 1000) },
        })
        .catch(() => {});

      if (project?.video && ['invalid_format', 'no_audio', 'video_too_long'].includes(appError.code)) {
        await videoService.markFailed(project.video.id, appError.message);
      }

      if (project) {
        await notificationService.notify({
          userId: project.userId,
          kind: 'project_failed',
          data: { clipTitle: project.name },
          level: NotificationLevel.ERROR,
          title: 'A análise falhou',
          body: `${project.name}: ${inPortuguese(appError.message)}`,
          href: `/projects/${project.id}`,
        });
      }
    }
  } finally {
    stopHeartbeat();
    await pruneJobLogs(jobId).catch(() => {});
  }
}

async function runRenderJob(renderJobId: string): Promise<void> {
  const job = await prisma.renderJob.findUnique({
    where: { id: renderJobId },
    include: { clip: { include: { project: true } } },
  });
  if (!job) return;

  const controller = new AbortController();
  const stopHeartbeat = startHeartbeat(renderJobId, 'render', controller);
  let lastProgressWrite = 0;

  try {
    const result = await renderingService.execute(renderJobId, {
      signal: controller.signal,
      onProgress: async (fraction) => {
        const now = Date.now();
        if (now - lastProgressWrite < 900 && fraction < 1) return;
        lastProgressWrite = now;
        await prisma.renderJob
          .update({ where: { id: renderJobId }, data: { progress: Math.min(1, fraction) * 100 } })
          .catch(() => {});
      },
    });

    const current = await renderingService.isCurrent(job.clipId, job.spec as unknown as RenderSpec);
    await prisma.$transaction([
      prisma.renderJob.update({
        where: { id: renderJobId },
        data: {
          status: JobStatus.COMPLETED,
          progress: 100,
          outputKey: result.outputKey,
          posterKey: result.posterKey,
          sizeBytes: BigInt(Math.round(result.sizeBytes)),
          durationSec: result.durationSec,
          finishedAt: new Date(),
          errorMessage: null,
          dedupeKey: null,
        },
      }),
      prisma.clip.update({
        where: { id: job.clipId },
        data: {
          status: current ? ClipStatus.RENDERED : ClipStatus.READY,
          errorMessage: null,
          ...(result.posterKey ? { thumbnailKey: result.posterKey } : {}),
        },
      }),
    ]);

    await usageService.record(job.clip.project.userId, { renderSeconds: result.durationSec });
    await usageService.refreshStorage(job.clip.project.userId).catch(() => 0);

    await notificationService.notify({
      userId: job.clip.project.userId,
      kind: 'render',
      data: { clipId: job.clipId, clipTitle: job.clip.title, thumbnailKey: job.clip.thumbnailKey },
      level: NotificationLevel.SUCCESS,
      title: 'Vídeo pronto',
      body: job.clip.title,
      href: `/projects/${job.clip.projectId}`,
    });
  } catch (err) {
    if (err instanceof CommandCancelledError || controller.signal.aborted) {
      await prisma.$transaction([
        prisma.renderJob.update({
          where: { id: renderJobId },
          data: { status: JobStatus.CANCELLED, finishedAt: new Date(), dedupeKey: null },
        }),
        prisma.clip.update({ where: { id: job.clipId }, data: { status: ClipStatus.READY } }),
      ]).catch(() => {});
      return;
    }

    const appError = toAppError(err);
    const finalAttempt = job.attempts >= job.maxAttempts || !appError.retryable;

    await prisma.renderJob
      .update({
        where: { id: renderJobId },
        data: {
          status: finalAttempt ? JobStatus.FAILED : JobStatus.PENDING,
          errorMessage: appError.message.slice(0, 1000),
          finishedAt: finalAttempt ? new Date() : null,
          lockedBy: null,
          heartbeatAt: null,
          dedupeKey: finalAttempt ? null : undefined,
        },
      })
      .catch(() => {});

    if (finalAttempt) {
      await prisma.clip
        .update({
          where: { id: job.clipId },
          data: { status: ClipStatus.FAILED, errorMessage: appError.message.slice(0, 1000) },
        })
        .catch(() => {});

      await notificationService.notify({
        userId: job.clip.project.userId,
        kind: 'render_failed',
        data: { clipId: job.clipId, clipTitle: job.clip.title, thumbnailKey: job.clip.thumbnailKey },
        level: NotificationLevel.ERROR,
        title: 'A renderização falhou',
        body: `${job.clip.title}: ${inPortuguese(appError.message)}`,
        href: `/projects/${job.clip.projectId}`,
      });
    }
  } finally {
    stopHeartbeat();
  }
}

/**
 * Start the worker. Concurrency is per-queue: `WORKER_CONCURRENCY` pipeline
 * slots and `RENDER_CONCURRENCY` ffmpeg slots, so a burst of renders cannot
 * starve analysis (and vice versa).
 */
export function startWorker(): WorkerHandle {
  const id = `worker-${process.pid}-${randomUUID().slice(0, 8)}`;
  let stopped = false;
  let activePipelines = 0;
  let activeRenders = 0;
  const inFlight = new Set<Promise<void>>();

  const track = (promise: Promise<void>) => {
    inFlight.add(promise);
    promise.finally(() => inFlight.delete(promise));
  };

  // With one job at a time, the analysis of a long video would hold every
  // render for hours. Between two of its AI calls it steps aside instead: it
  // waits there, doing nothing, until no render is left.
  let aside = 0;
  const stepAside = async (meter: AiMeter, signal: AbortSignal) => {
    const wait = async () => !stopped && !signal.aborted && (activeRenders > 0 || (await rendersWaiting().catch(() => false)));
    if (!(await wait())) return;
    let counted = false;
    try {
      do {
        // A call of the same job may still be running beside this one.
        if (!counted && meter.open === 0) {
          counted = true;
          aside++;
        }
        await sleep(env.WORKER_POLL_MS);
      } while (await wait());
    } finally {
      if (counted) aside--;
    }
  };

  const freeForPipeline = () =>
    activePipelines < env.WORKER_CONCURRENCY && !(env.WORKER_EXCLUSIVE && activePipelines + activeRenders > 0);
  const freeForRender = () =>
    activeRenders < env.RENDER_CONCURRENCY && !(env.WORKER_EXCLUSIVE && (activeRenders > 0 || (activePipelines > 0 && aside === 0)));

  let swept = 0;
  const loop = async () => {
    while (!stopped) {
      let didWork = false;

      try {
        if (Date.now() - swept > 60_000) {
          swept = Date.now();
          await closeLostWork();
        }
        // Renders first: when only one job may run, a clip someone asked for
        // must not wait behind every video still in the queue.
        if (freeForRender()) {
          // Counted before the claim, so an analysis stepping aside does not
          // see the queue empty while its render is being picked up.
          activeRenders++;
          const renderId = await claimNextRenderJob(id).finally(() => activeRenders--);
          if (renderId) {
            didWork = true;
            activeRenders++;
            track(
              runRenderJob(renderId)
                .catch((err) => console.error('[worker] render crashed', err))
                .finally(() => {
                  activeRenders--;
                }),
            );
          }
        }

        if (freeForPipeline()) {
          const jobId = await claimNextJob(id);
          if (jobId) {
            didWork = true;
            activePipelines++;
            track(
              runProcessingJob(jobId, env.WORKER_EXCLUSIVE ? stepAside : undefined)
                .catch((err) => console.error('[worker] pipeline crashed', err))
                .finally(() => {
                  activePipelines--;
                }),
            );
          }
        }
      } catch (err) {
        // A database blip must not kill the loop.
        console.error('[worker] poll failed', (err as Error).message);
        await sleep(3000);
      }

      // Poll fast while there is work, slowly when idle.
      await sleep(didWork ? 50 : env.WORKER_POLL_MS);
    }
  };

  void loop();
  console.log(`[worker] ${id} started (pipelines: ${env.WORKER_CONCURRENCY}, renders: ${env.RENDER_CONCURRENCY})`);

  return {
    id,
    running: () => !stopped,
    stop: async () => {
      stopped = true;
      await Promise.allSettled([...inFlight]);
      console.log(`[worker] ${id} stopped`);
    },
  };
}

/**
 * Reclaim work that was RUNNING when the process died.
 * Called once at startup: without it, a crash during a render leaves the clip
 * stuck on "Rendering" forever.
 */
export async function recoverStaleJobs(): Promise<{ jobs: number; renders: number }> {
  const staleBefore = new Date(Date.now() - env.JOB_STALE_MS);

  const jobs = await prisma.job.updateMany({
    where: {
      status: JobStatus.RUNNING,
      OR: [{ heartbeatAt: null }, { heartbeatAt: { lt: staleBefore } }],
    },
    data: { status: JobStatus.PENDING, lockedBy: null, lockedAt: null, heartbeatAt: null },
  });

  const renders = await prisma.renderJob.updateMany({
    where: {
      status: JobStatus.RUNNING,
      OR: [{ heartbeatAt: null }, { heartbeatAt: { lt: staleBefore } }],
    },
    data: { status: JobStatus.PENDING, lockedBy: null, lockedAt: null, heartbeatAt: null },
  });

  if (jobs.count || renders.count) {
    console.log(`[worker] recovered ${jobs.count} job(s) and ${renders.count} render(s) from a previous run`);
  }

  // A process killed mid-upload leaves a partial file that nothing else ever
  // removes, and which the storage meter cannot see.
  try {
    const { getStorage } = await import('@/storage');
    const storage = getStorage();
    if (storage instanceof LocalStorage) {
      const swept = await storage.sweepTempFiles();
      if (swept.files) {
        console.log(`[worker] swept ${swept.files} abandoned upload(s), reclaiming ${swept.bytes} bytes`);
      }
    }
  } catch (err) {
    console.warn('[worker] temp sweep failed:', (err as Error).message);
  }

  return { jobs: jobs.count, renders: renders.count };
}
