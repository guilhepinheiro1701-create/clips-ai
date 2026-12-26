/**
 * Re-plan a clip's framing.
 *
 * `mode: "auto"` re-runs subject detection over the clip's current time range
 * (which matters after a trim). `mode: "manual"` pins a static window from a
 * normalised centre point the user dragged in the editor. `mode: "keep"` keeps
 * the framing there is. Any mode takes `shots`: stretches framed by hand on top.
 */
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { requireOwnedClip } from '@/services/projects';
import { getStorage } from '@/storage';
import { applyShots, manualPlan, MAX_WIDE } from '@/video/reframe';
import { autoReframe } from '@/services/reframe';
import { hasFfmpeg } from '@/video/ffmpeg';
import { clipSelect, toClipDto } from '@/services/clips';
import { aspectRatioSchema, layoutRectSchema } from '@/lib/validation';
import { fromJson, fromJsonOr, toJson } from '@/lib/json';
import type { EditorState } from '@/lib/editor-state';
import type { AspectRatio, ReframePlan } from '@/types';

export const runtime = 'nodejs';
export const maxDuration = 300;

// Seconds of the clip, before cuts and speed: the time edit_clip uses.
const shots = z
  .array(
    z
      .object({
        from: z.number().min(0).max(86_400),
        to: z.number().min(0).max(86_400),
        view: z.enum(['wide', 'closed']),
        centerX: z.number().min(0).max(1).optional(),
        centerY: z.number().min(0).max(1).optional(),
      })
      .refine((s) => s.to > s.from, 'A stretch has to end after it starts.'),
  )
  .max(40)
  .optional();

const schema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('auto'),
    aspectRatio: aspectRatioSchema.optional(),
    smoothing: z.number().min(0.02).max(0.9).optional(),
    // The webcam panel of a gameplay layout, in source pixels: the game crop
    // follows what is outside it. Omitted: the clip's saved split layout.
    facecam: layoutRectSchema.nullable().optional(),
    shots,
  }),
  z.object({
    mode: z.literal('manual'),
    aspectRatio: aspectRatioSchema.optional(),
    centerX: z.number().min(0).max(1),
    centerY: z.number().min(0).max(1),
    shots,
  }),
  z.object({ mode: z.literal('keep'), shots }),
]);

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  const body = await parseBody(req, schema);

  const video = clip.project.video;
  if (!video?.width || !video.height) {
    throw errors.validation('The source video dimensions are unknown. Re-run the analysis first.');
  }

  const aspectRatio = ((body.mode === 'keep' ? undefined : (body.aspectRatio as AspectRatio)) ?? clip.aspectRatio) as AspectRatio;

  const withShots = (plan: ReframePlan) => {
    if (!body.shots?.length) return plan;
    const length = clip.end - clip.start;
    const late = body.shots.find((s) => s.from >= length);
    if (late) throw errors.validation(`A stretch starts at ${late.from} s, but the clip has ${length.toFixed(1)} s.`);
    const framed = applyShots(
      plan,
      body.shots.map((s) => ({ start: clip.start + s.from, end: clip.start + Math.min(s.to, length), view: s.view, centerX: s.centerX, centerY: s.centerY })),
    );
    if ((framed.wide?.length ?? 0) > MAX_WIDE) throw errors.validation(`At most ${MAX_WIDE} wide stretches fit in a clip.`);
    return framed;
  };

  if (body.mode !== 'auto') {
    const saved = body.mode === 'keep' ? fromJson<ReframePlan>(clip.reframe) : null;
    const [x, y] = body.mode === 'manual' ? [body.centerX, body.centerY] : [0.5, 0.44];
    const plan = withShots(saved?.keyframes?.length ? saved : manualPlan(video.width, video.height, aspectRatio, x, y, clip.start));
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
    const { plan: tracked, detections } = await autoReframe({
      filePath: localPath,
      sourceWidth: video.width,
      sourceHeight: video.height,
      aspectRatio,
      start: clip.start,
      end: clip.end,
      smoothing: body.smoothing,
      facecam: body.facecam !== undefined ? body.facecam : savedCam(clip.editorState),
    });
    const plan = withShots(tracked);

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
