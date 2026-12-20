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
import { manualPlan } from '@/video/reframe';
import { autoReframe } from '@/services/reframe';
import { hasFfmpeg } from '@/video/ffmpeg';
import { clipSelect, toClipDto } from '@/services/clips';
import { toJson } from '@/lib/json';
import { aspectRatioSchema, layoutRectSchema } from '@/lib/validation';
import { fromJsonOr } from '@/lib/json';
import type { EditorState } from '@/lib/editor-state';
import type { AspectRatio } from '@/types';

export const runtime = 'nodejs';
export const maxDuration = 300;

const schema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('auto'),
    aspectRatio: aspectRatioSchema.optional(),
    smoothing: z.number().min(0.02).max(0.9).optional(),
    // The webcam panel of a gameplay layout, in source pixels: the game crop
    // follows what is outside it. Omitted: the clip's saved split layout.
    facecam: layoutRectSchema.nullable().optional(),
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
    const { plan, detections } = await autoReframe({
      filePath: localPath,
      sourceWidth: video.width,
      sourceHeight: video.height,
      aspectRatio,
      start: clip.start,
      end: clip.end,
      smoothing: body.smoothing,
      facecam: body.facecam !== undefined ? body.facecam : savedCam(clip.editorState),
    });

    const updated = await prisma.clip.update({
      where: { id: clip.id },
      data: { untouched: false, reframe: toJson(plan), aspectRatio },
      select: clipSelect,
    });

    return json({ clip: toClipDto(updated), detections });
  } finally {
    await cleanup();
  }
}, { rateLimit: 'ai' });

/** The cam panel of the clip's saved split layout, if it has one. */
function savedCam(raw: unknown) {
  const layout = fromJsonOr<EditorState>(raw, {}).layout;
  return layout?.kind === 'split' ? layout.cam : null;
}
