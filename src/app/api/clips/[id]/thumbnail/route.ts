/**
 * Re-capture a clip's thumbnail at a chosen time.
 *
 * The frame is taken through the clip's reframe plan, so the thumbnail matches
 * what a viewer sees rather than showing an uncropped source frame.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { requireOwnedClip } from '@/services/projects';
import { getStorage, storageKeys } from '@/storage';
import { hasFfmpeg } from '@/video/ffmpeg';
import { renderPoster } from '@/video/render';
import { renderingService } from '@/services/rendering';
import { clipSelect, toClipDto } from '@/services/clips';
import { clamp } from '@/lib/utils';

export const runtime = 'nodejs';
export const maxDuration = 120;

const schema = z.object({
  /** Clip-relative seconds. */
  time: z.number().min(0).max(86_400),
});

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  const { time } = await parseBody(req, schema);

  if (!(await hasFfmpeg())) {
    throw new AppError('ffmpeg_unavailable', 'ffmpeg is required to capture a frame.', {
      action: 'Install ffmpeg, or set FFMPEG_PATH, then try again.',
    });
  }

  const video = clip.project.video;
  if (!video?.storageKey) throw errors.validation('The source video is no longer available.');

  const clipDuration = Math.max(0.1, clip.end - clip.start);
  const relative = clamp(time, 0, clipDuration - 0.05);

  const spec = await renderingService.buildSpec(clip.id);
  const storage = getStorage();
  const source = await storage.toLocalPath(video.storageKey);
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-thumb-'));
  const outputPath = path.join(workDir, 'thumb.jpg');

  try {
    await renderPoster({ inputPath: source.path, outputPath, spec, timeSec: relative });

    // A stable key would be served from cache after an update; version it.
    const key = storageKeys.clip(user.id, clip.projectId, clip.id, `thumb-${Date.now()}.jpg`);
    await storage.putFile(key, outputPath, 'image/jpeg');

    const previousKey = clip.thumbnailKey;
    const updated = await prisma.clip.update({
      where: { id: clip.id },
      data: { untouched: false, thumbnailKey: key, thumbnailTime: clip.start + relative },
      select: clipSelect,
    });

    // Remove the old file only after the new one is committed.
    if (previousKey && previousKey !== key) {
      await storage.delete(previousKey).catch(() => {});
    }

    return json({ clip: toClipDto(updated) });
  } catch (err) {
    throw new AppError('render_failed', `Could not capture that frame: ${(err as Error).message}`, {
      cause: err,
      retryable: true,
    });
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
    await source.cleanup();
  }
}, { rateLimit: 'render' });
