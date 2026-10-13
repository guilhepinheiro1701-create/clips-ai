/**
 * Checks shared by the routes that queue a VOD edit.
 */
import 'server-only';
import { JobStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { processingDedupeKey } from '@/services/jobs';
import { readVodState } from './state';

/** The project's stream state, refusing when there is none or processing is under way. */
export async function requireEditableStream(projectId: string) {
  const video = await prisma.video.findUnique({ where: { projectId }, select: { vod: true, storageKey: true } });
  const state = readVodState(video?.vod);
  if (!state) throw errors.validation('This project was not made from a stream VOD.');
  if (!video?.storageKey || !state.sections.length) {
    throw errors.conflict('The stream is still being processed. Try again when it has finished.');
  }
  const processing = await prisma.job.findUnique({ where: { dedupeKey: processingDedupeKey(projectId) }, select: { status: true } });
  if (processing && (processing.status === JobStatus.PENDING || processing.status === JobStatus.RUNNING)) {
    throw errors.conflict('The analysis is running on this project. Try again when it has finished.');
  }
  return state;
}
