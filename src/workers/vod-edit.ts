/**
 * The VOD edit job: fetch more of a stream for one clip, after processing.
 *
 * Two steps the user can watch — fetching that part of the stream, then
 * preparing the clip (framing, captions, thumbnail) — reported as they go.
 */
import { prisma } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { completeStep, logJob, startStep, updateStepProgress, type VodEditPayload } from '@/services/jobs';
import { clipAtVodTime, extendClip, type EditContext } from '@/vod/extend';
import type { PipelineContext } from './steps';

export interface VodEditResult {
  clipId: string;
  fetched: boolean;
  kind: VodEditPayload['kind'];
}

export async function runVodEdit(ctx: PipelineContext): Promise<VodEditResult> {
  const job = await prisma.job.findUniqueOrThrow({ where: { id: ctx.jobId }, select: { payload: true } });
  const payload = job.payload as VodEditPayload | null;
  if (!payload || (payload.kind !== 'extend' && payload.kind !== 'clipAt')) {
    throw new AppError('validation_error', 'This job does not say what to fetch.', { retryable: false });
  }

  const noteDegraded = async (reason: string) => {
    await logJob(ctx.jobId, 'warn', reason);
  };
  const throttled = (key: 'vod_more' | 'vod_more_clip') => {
    let last = 0;
    return async (fraction: number) => {
      const now = Date.now();
      if (now - last < 900 && fraction < 1) return;
      last = now;
      await updateStepProgress(ctx.jobId, key, fraction).catch(() => {});
    };
  };

  let current: 'vod_more' | 'vod_more_clip' = 'vod_more';
  await startStep(ctx.jobId, 'vod_more');
  const fetchCtx: EditContext = {
    signal: ctx.signal,
    report: throttled('vod_more'),
    log: (m) => logJob(ctx.jobId, 'info', m, 'vod_more'),
    noteDegraded,
  };
  const reportFinish = throttled('vod_more_clip');
  // The second step starts the first time the finishing work reports in.
  const finish: EditContext = {
    signal: ctx.signal,
    report: async (f) => {
      if (current === 'vod_more') {
        current = 'vod_more_clip';
        await completeStep(ctx.jobId, 'vod_more');
        await startStep(ctx.jobId, 'vod_more_clip');
      }
      await reportFinish(f);
    },
    log: (m) => logJob(ctx.jobId, 'info', m, 'vod_more_clip'),
    noteDegraded,
  };

  await ctx.checkCancelled();
  const result =
    payload.kind === 'extend'
      ? await extendClip(payload.clipId, { before: payload.before, after: payload.after }, { ...fetchCtx, finish })
      : await clipAtVodTime(
          (await prisma.job.findUniqueOrThrow({ where: { id: ctx.jobId }, select: { projectId: true } })).projectId,
          { vodTime: payload.vodTime, momentId: payload.momentId },
          { ...fetchCtx, finish },
        );

  if (current === 'vod_more') {
    await completeStep(ctx.jobId, 'vod_more');
    await startStep(ctx.jobId, 'vod_more_clip');
  }
  await completeStep(ctx.jobId, 'vod_more_clip');
  return { ...result, kind: payload.kind };
}

/** Which step a failure belongs to, for marking it failed. */
export async function failingStep(jobId: string): Promise<'vod_more' | 'vod_more_clip'> {
  const steps = await prisma.jobStep.findMany({ where: { jobId, status: 'RUNNING' }, select: { key: true } });
  return steps.some((s) => s.key === 'vod_more_clip') ? 'vod_more_clip' : 'vod_more';
}
