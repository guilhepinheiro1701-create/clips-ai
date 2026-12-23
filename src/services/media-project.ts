/** A library video as the source of a project: to cut it, caption it, or edit it whole. */
import 'server-only';
import { ProjectStatus, VideoSource, VideoStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { toJson } from '@/lib/json';
import { getStorage, storageKeys } from '@/storage';
import { DEFAULT_PROCESSING_OPTIONS } from '@/types';
import { requireMedia } from './media';

export async function projectFromMedia(userId: string, mediaId: string, name?: string): Promise<string> {
  const media = await requireMedia(userId, mediaId);
  if (media.status !== 'ready' || media.kind !== 'video') throw errors.validation('That needs a video that has finished importing.');
  const project = await prisma.project.create({
    data: { userId, name: (name?.trim() || media.name).slice(0, 120), status: ProjectStatus.DRAFT, options: toJson(DEFAULT_PROCESSING_OPTIONS) },
  });
  const storage = getStorage();
  const key = storageKeys.video(userId, project.id, 'source.mp4');
  const local = await storage.toLocalPath(media.storageKey);
  try {
    const stored = await storage.putFile(key, local.path, 'video/mp4');
    await prisma.video.create({
      data: {
        projectId: project.id, status: VideoStatus.UPLOADED, source: VideoSource.UPLOAD, originalName: `${media.name}.mp4`.slice(0, 255), mimeType: 'video/mp4',
        storageKey: key, sizeBytes: BigInt(stored.sizeBytes), durationSec: media.durationSec, width: media.width, height: media.height,
      },
    });
  } catch (err) {
    await prisma.project.delete({ where: { id: project.id } }).catch(() => {});
    throw err;
  } finally {
    await local.cleanup();
  }
  return project.id;
}
