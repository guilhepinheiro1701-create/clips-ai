/**
 * Running one pipeline step: resume, progress and cancellation semantics.
 * Shared by the video pipeline and the VOD steps that run in front of it.
 */
import { JobStepStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { toAppError } from '@/lib/errors';
import { completeStep, failStep, logJob, startStep, updateStepProgress } from '@/services/jobs';
import { CommandCancelledError } from '@/video/process';
import type { PipelineStepKey } from '@/types';

export class JobCancelledError extends Error {
  constructor() {
    super('Job cancelled');
    this.name = 'JobCancelledError';
  }
}

export interface PipelineContext {
  jobId: string;
  projectId: string;
  signal: AbortSignal;
  /** Throws JobCancelledError if the user asked to stop. */
  checkCancelled: () => Promise<void>;
}

/** Progress writes are throttled: one DB round trip per 900 ms per step. */
function throttleProgress(jobId: string, key: PipelineStepKey) {
  let last = 0;
  let pending: number | null = null;
  return async (fraction: number) => {
    pending = fraction;
    const now = Date.now();
    if (now - last < 900 && fraction < 1) return;
    last = now;
    const value = pending;
    pending = null;
    await updateStepProgress(jobId, key, value).catch(() => {});
  };
}

/**
 * Run one step, honouring resume semantics and translating cancellation.
 * Returns the value the step produced, or `undefined` when it was skipped.
 */
export async function step<T>(
  ctx: PipelineContext,
  key: PipelineStepKey,
  fn: (report: (fraction: number) => Promise<void>) => Promise<T>,
  options: { skipIfCompleted?: boolean } = {},
): Promise<T | undefined> {
  await ctx.checkCancelled();

  if (options.skipIfCompleted !== false) {
    const existing = await prisma.jobStep.findUnique({
      where: { jobId_key: { jobId: ctx.jobId, key } },
      select: { status: true },
    });
    if (existing?.status === JobStepStatus.COMPLETED) {
      await logJob(ctx.jobId, 'debug', `Step "${key}" already completed — resuming past it.`, key);
      return undefined;
    }
  }

  await startStep(ctx.jobId, key);
  const report = throttleProgress(ctx.jobId, key);

  try {
    const result = await fn(report);
    await completeStep(ctx.jobId, key);
    return result;
  } catch (err) {
    if (err instanceof JobCancelledError || err instanceof CommandCancelledError) {
      throw new JobCancelledError();
    }
    const appError = toAppError(err);
    await failStep(ctx.jobId, key, appError.message);
    await logJob(ctx.jobId, 'error', `${key} failed: ${appError.message}`, key, {
      code: appError.code,
    });
    throw appError;
  }
}

