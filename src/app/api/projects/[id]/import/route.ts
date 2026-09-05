/**
 * Import a video from a URL.
 *
 * Only direct media URLs are fetched. Platform links (YouTube, TikTok, …) are
 * rejected with an explanation rather than silently failing: downloading from
 * them requires an extractor and, more importantly, permission that we cannot
 * assume the user has. The response tells them exactly that.
 */
import { Readable } from 'node:stream';
import { VideoSource, VideoStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { json, parseBody, route } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { planLimits } from '@/lib/auth';
import { getStorage, storageKeys } from '@/storage';
import { importUrlSchema } from '@/lib/validation';
import { filenameFromUrl, safeFetch } from '@/lib/url';
import { requireOwnedProject } from '@/services/projects';
import { sniffVideoMagic, validateUploadMetadata } from '@/services/video';
import { usageService } from '@/services/usage';

export const runtime = 'nodejs';
export const maxDuration = 600;

/** Hosts whose media cannot be fetched from a plain URL. */
const PLATFORM_HOSTS = [
  'youtube.com', 'youtu.be', 'tiktok.com', 'instagram.com', 'facebook.com',
  'twitter.com', 'x.com', 'vimeo.com', 'twitch.tv', 'linkedin.com', 'dailymotion.com',
];

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const project = await requireOwnedProject(params.id, user.id);
  const { url, filename: requestedName } = await parseBody(req, importUrlSchema);

  const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  if (PLATFORM_HOSTS.some((p) => host === p || host.endsWith(`.${p}`))) {
    throw new AppError(
      'validation_error',
      `${host} does not serve a direct video file, and downloading from it would require bypassing their terms of service.`,
      { action: 'Download the video yourself, then upload the file here.' },
    );
  }

  const limits = planLimits(user.plan);
  const maxBytes = Math.min(limits.maxUploadBytes, env.MAX_UPLOAD_BYTES);

  const response = await safeFetch(url, {
    headers: { accept: 'video/*,application/octet-stream;q=0.9,*/*;q=0.5' },
  }).catch((err) => {
    if (err instanceof AppError) throw err;
    throw new AppError('upload_failed', `Could not reach that URL: ${(err as Error).message}`);
  });

  if (!response.ok) {
    throw new AppError('upload_failed', `That URL returned ${response.status} ${response.statusText}.`, {
      action: 'Check the link is public and points directly at a video file.',
    });
  }

  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
  const contentLength = Number(response.headers.get('content-length') ?? 0);
  const filename = (requestedName || filenameFromUrl(url)).slice(0, 200);

  if (contentType && !contentType.startsWith('video/') && contentType !== 'application/octet-stream') {
    throw new AppError('invalid_format', `That URL served "${contentType}", not a video file.`, {
      action: 'Link directly to an .mp4, .mov, .webm or .mkv file.',
    });
  }

  if (contentLength) {
    const check = validateUploadMetadata(filename, contentType, contentLength, { maxBytes });
    if (!check.ok) throw new AppError(check.code ?? 'upload_failed', check.message ?? 'Import rejected.');
  }

  if (!response.body) throw new AppError('upload_failed', 'That URL returned an empty response.');

  const storage = getStorage();
  const key = storageKeys.video(user.id, project.id, filename);

  const video = await prisma.video.upsert({
    where: { projectId: project.id },
    create: {
      projectId: project.id,
      status: VideoStatus.UPLOADING,
      source: VideoSource.URL,
      sourceUrl: url.slice(0, 2048),
      originalName: filename,
      mimeType: contentType || 'video/mp4',
      storageKey: key,
      sizeBytes: BigInt(0),
    },
    update: {
      status: VideoStatus.UPLOADING,
      source: VideoSource.URL,
      sourceUrl: url.slice(0, 2048),
      originalName: filename,
      mimeType: contentType || 'video/mp4',
      storageKey: key,
      sizeBytes: BigInt(0),
      audioKey: null,
      posterKey: null,
      errorMessage: null,
      durationSec: 0,
    },
  });

  let received = 0;
  let sniffed = false;
  let header = Buffer.alloc(0);

  const source = Readable.fromWeb(response.body as never);
  const guarded = new Readable({ read() {} });

  source.on('data', (chunk: Buffer) => {
    received += chunk.length;
    if (received > maxBytes) {
      guarded.destroy(new AppError('file_too_large', 'The remote file exceeded your plan’s size limit.'));
      source.destroy();
      return;
    }
    if (!sniffed) {
      header = Buffer.concat([header, chunk]);
      if (header.length >= 16) {
        sniffed = true;
        if (!sniffVideoMagic(header)) {
          guarded.destroy(
            new AppError('invalid_format', 'That URL does not serve a recognised video container.'),
          );
          source.destroy();
          return;
        }
      }
    }
    guarded.push(chunk);
  });
  source.on('end', () => {
    if (!sniffed && !sniffVideoMagic(header)) {
      guarded.destroy(new AppError('invalid_format', 'That URL does not serve a recognised video container.'));
      return;
    }
    guarded.push(null);
  });
  source.on('error', (err) => guarded.destroy(err));

  try {
    const stored = await storage.putStream(key, guarded, video.mimeType);
    await prisma.video.update({
      where: { id: video.id },
      data: { status: VideoStatus.UPLOADED, sizeBytes: BigInt(stored.sizeBytes) },
    });
    await usageService.addStorageBytes(user.id, stored.sizeBytes).catch(() => {});

    return json({
      video: {
        id: video.id,
        originalName: filename,
        sizeBytes: stored.sizeBytes,
        status: VideoStatus.UPLOADED,
      },
    });
  } catch (err) {
    await storage.delete(key).catch(() => {});
    await prisma.video
      .update({
        where: { id: video.id },
        data: {
          status: VideoStatus.FAILED,
          errorMessage: err instanceof Error ? err.message.slice(0, 500) : 'Import failed',
        },
      })
      .catch(() => {});
    if (err instanceof AppError) throw err;
    throw new AppError('upload_failed', `The import did not complete: ${(err as Error).message}`, { cause: err });
  }
}, { rateLimit: 'upload' });
