/**
 * Find the pauses in a clip — and, when asked, the hesitations ("um", "éé")
 * and stutters, which are cut the same way (speech cleanup).
 *
 * Returns the ranges rather than saving them: the editor puts them into its
 * own state, where they are undoable and saved with everything else. The trim
 * comes from the request because the editor's current trim may not be saved
 * yet, and pauses outside it are of no use.
 */
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { requireOwnedClip } from '@/services/projects';
import { getStorage } from '@/storage';
import { hasFfmpeg } from '@/video/ffmpeg';
import { energyAt, sampleAudioEnergy } from '@/video/audio-energy';
import { fromJson } from '@/lib/json';
import { clipRemovals, findFillers, findPauses, mergeRanges, outputDuration } from '@/lib/pauses';
import type { TranscriptWord } from '@/types';

export const runtime = 'nodejs';
export const maxDuration = 120;

const schema = z.object({
  minPauseSec: z.number().min(0.25).max(3),
  fillers: z.boolean().optional(),
  repeats: z.boolean().optional(),
  start: z.number().min(0).optional(),
  end: z.number().min(0).optional(),
});

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  const body = await parseBody(req, schema);

  const video = clip.project.video;
  if (!video?.storageKey) throw new AppError('not_found', 'The source video is missing from storage.');

  const start = body.start ?? clip.start;
  const end = body.end ?? clip.end;
  if (end - start < 0.5 || end > (video.durationSec || Infinity) + 0.05) {
    throw errors.validation('The clip range is not inside the source video.');
  }

  const transcript = await prisma.transcript.findUnique({ where: { videoId: video.id }, select: { id: true } });
  if (!transcript) throw errors.validation('This video has no transcript, so there are no words to find pauses between.');

  const segments = await prisma.transcriptSegment.findMany({
    where: { transcriptId: transcript.id, end: { gt: start }, start: { lt: end } },
    orderBy: { index: 'asc' },
    select: { words: true },
  });
  const words = segments.flatMap((s) => fromJson<TranscriptWord[]>(s.words) ?? []);
  if (!words.length) {
    throw errors.validation('The transcript has no word timings for this clip, so pauses cannot be placed.');
  }

  // Loudness is what tells dead air from a laugh or a gunshot between words.
  // Without ffmpeg the pauses are judged by the words alone.
  let loudness: ((a: number, b: number) => number) | undefined;
  if (await hasFfmpeg()) {
    const { path: localPath, cleanup } = await getStorage().toLocalPath(video.storageKey);
    try {
      const envelope = await sampleAudioEnergy({ filePath: localPath, start, duration: end - start, signal: req.signal });
      loudness = (a, b) => {
        let sum = 0;
        let n = 0;
        for (let t = a; t < b; t += 1 / envelope.hz) {
          sum += energyAt(envelope, t);
          n++;
        }
        return n ? sum / n : 0;
      };
    } finally {
      await cleanup();
    }
  }

  const pauses = findPauses({ words, clipStart: start, clipEnd: end, minPauseSec: body.minPauseSec, loudness });
  const cleanup =
    body.fillers || body.repeats
      ? findFillers({ words, clipStart: start, clipEnd: end, fillers: Boolean(body.fillers), repeats: Boolean(body.repeats) })
      : [];
  const ranges = mergeRanges([...pauses, ...cleanup]);
  const removed = clipRemovals(ranges, start, end);
  return json({
    ranges,
    fillerCuts: cleanup.length,
    judgedByLoudness: Boolean(loudness),
    durationSec: end - start,
    outputDurationSec: outputDuration(end - start, removed),
  });
});
