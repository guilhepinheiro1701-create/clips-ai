/**
 * Re-plan a clip's framing.
 *
 * `mode: "auto"` re-runs subject detection over the clip's current time range
 * (which matters after a trim). `mode: "manual"` pins a static window from a
 * normalised centre point the user dragged in the editor.
 */
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { requireOwnedClip } from '@/services/projects';
import { getStorage } from '@/storage';
import { getSubjectDetector } from '@/video/subject';
import { manualPlan, planReframe } from '@/video/reframe';
import { hasFfmpeg } from '@/video/ffmpeg';
import { clipSelect, toClipDto } from '@/services/clips';
import { toJson } from '@/lib/json';
import { aspectRatioSchema } from '@/lib/validation';
import type { AspectRatio } from '@/types';

export const runtime = 'nodejs';
export const maxDuration = 300;

const schema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('auto'),
    aspectRatio: aspectRatioSchema.optional(),
    smoothing: z.number().min(0.02).max(0.9).optional(),
  }),
  z.object({
    mode: z.literal('manual'),
    aspectRatio: aspectRatioSchema.optional(),
    centerX: z.number().min(0).max(1),
    centerY: z.number().min(0).max(1),
  }),
]);

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  const body = await parseBody(req, schema);

  const video = clip.project.video;
  if (!video?.width || !video.height) {
    throw errors.validation('The source video dimensions are unknown. Re-run the analysis first.');
  }

  const aspectRatio = ((body.aspectRatio as AspectRatio) ?? clip.aspectRatio) as AspectRatio;

  if (body.mode === 'manual') {
    const plan = manualPlan(video.width, video.height, aspectRatio, body.centerX, body.centerY, clip.start);
    const updated = await prisma.clip.update({
      where: { id: clip.id },
      data: { untouched: false, reframe: toJson(plan), aspectRatio },
      select: clipSelect,
    });
    return json({ clip: toClipDto(updated) });
  }

  if (!(await hasFfmpeg())) {
    throw new AppError('ffmpeg_unavailable', 'ffmpeg is required to detect the subject.', {
      action: 'Install ffmpeg, or drag the frame manually instead.',
    });
  }
  if (!video.storageKey) throw errors.validation('The source video is missing from storage.');

  const storage = getStorage();
  const { path: localPath, cleanup } = await storage.toLocalPath(video.storageKey);

  try {
    const detections = await getSubjectDetector().detect({
      filePath: localPath,
      start: clip.start,
      duration: Math.max(0.5, clip.end - clip.start),
      fps: 2,
    });

    const plan = planReframe({
      aspectRatio,
      sourceWidth: video.width,
      sourceHeight: video.height,
      detections,
      start: clip.start,
      end: clip.end,
      smoothing: body.smoothing,
    });

    const updated = await prisma.clip.update({
      where: { id: clip.id },
      data: { untouched: false, reframe: toJson(plan), aspectRatio },
      select: clipSelect,
    });

    return json({ clip: toClipDto(updated), detections: detections.length });
  } finally {
    await cleanup();
  }
}, { rateLimit: 'ai' });
