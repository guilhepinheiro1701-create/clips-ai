/**
 * Video upload.
 *
 * The file is streamed to storage rather than buffered: a 2 GB upload must not
 * become 2 GB of heap. Validation happens in three layers, cheapest first:
 *
 *   1. filename extension + declared content type + declared size
 *   2. magic bytes, checked on the first chunk that arrives
 *   3. ffprobe, once the file has landed (the only real authority)
 *
 * Layer 3 runs inside the processing job, so this route stays fast.
 */
import { Readable } from 'node:stream';
import { VideoSource, VideoStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { json, route } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { planLimits } from '@/lib/auth';
import { getStorage, storageKeys } from '@/storage';
import { requireOwnedProject } from '@/services/projects';
import { sniffVideoMagic, validateUploadMetadata } from '@/services/video';
import { usageService } from '@/services/usage';

export const runtime = 'nodejs';
// Uploads can take a long time; do not let the platform cut them off early.
export const maxDuration = 600;

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const project = await requireOwnedProject(params.id, user.id);

  const existing = await prisma.video.findUnique({ where: { projectId: project.id } });
  if (existing && existing.status === VideoStatus.UPLOADING) {
    throw errors.conflict('An upload for this project is already in progress.');
  }

  const limits = planLimits(user.plan);
  const maxBytes = Math.min(limits.maxUploadBytes, env.MAX_UPLOAD_BYTES);

  const filename = decodeURIComponent(req.headers.get('x-file-name') ?? '').trim();
  const contentType = req.headers.get('x-file-type') ?? req.headers.get('content-type') ?? '';
  const declaredSize = Number(req.headers.get('x-file-size') ?? req.headers.get('content-length') ?? 0);

  if (!filename) {
    throw errors.validation('The upload is missing the x-file-name header.');
  }

  const check = validateUploadMetadata(filename, contentType, declaredSize, { maxBytes });
  if (!check.ok) {
    throw new AppError(check.code ?? 'upload_failed', check.message ?? 'Upload rejected.');
  }

  if (!req.body) throw errors.validation('The request had no body.');

  const storage = getStorage();
  const key = storageKeys.video(user.id, project.id, filename);

  const video = await prisma.video.upsert({
    where: { projectId: project.id },
    create: {
      projectId: project.id,
      status: VideoStatus.UPLOADING,
      source: VideoSource.UPLOAD,
      originalName: filename.slice(0, 255),
      mimeType: contentType.slice(0, 120) || 'video/mp4',
      storageKey: key,
      sizeBytes: BigInt(0),
    },
    update: {
      status: VideoStatus.UPLOADING,
      source: VideoSource.UPLOAD,
      originalName: filename.slice(0, 255),
      mimeType: contentType.slice(0, 120) || 'video/mp4',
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

  // A transform that enforces the size cap and the magic-byte check as bytes
  // flow past, so a lying Content-Length is caught mid-transfer.
  const source = Readable.fromWeb(req.body as never);
  const guarded = new Readable({
    read() {},
  });

  const abort = (err: Error) => {
    guarded.destroy(err);
    source.destroy();
  };

  source.on('data', (chunk: Buffer) => {
    received += chunk.length;

    if (received > maxBytes) {
      abort(
        new AppError(
          'file_too_large',
          `The upload exceeded the ${(maxBytes / (1024 * 1024 * 1024)).toFixed(1)} GB limit.`,
        ),
      );
      return;
    }

    if (!sniffed) {
      header = Buffer.concat([header, chunk]);
      if (header.length >= 16) {
        sniffed = true;
        if (!sniffVideoMagic(header)) {
          abort(
            new AppError(
              'invalid_format',
              'That file is not a recognised video container. Upload an MP4, MOV, MKV, WebM or AVI file.',
            ),
          );
          return;
        }
      }
    }

    guarded.push(chunk);
  });

  source.on('end', () => {
    // A file too small to sniff is a file too small to be a video.
    if (!sniffed && !sniffVideoMagic(header)) {
      guarded.destroy(new AppError('invalid_format', 'That file is not a recognised video container.'));
      return;
    }
    guarded.push(null);
  });

  source.on('error', (err) => abort(err));

  try {
    const stored = await storage.putStream(key, guarded, video.mimeType);

    await prisma.video.update({
      where: { id: video.id },
      data: { status: VideoStatus.UPLOADED, sizeBytes: BigInt(stored.sizeBytes) },
    });

    // Incremental: we know the exact size, and a full recount would add
    // storage-listing latency to every upload response.
    await usageService.addStorageBytes(user.id, stored.sizeBytes).catch(() => {});

    return json({
      video: {
        id: video.id,
        originalName: video.originalName,
        sizeBytes: stored.sizeBytes,
        status: VideoStatus.UPLOADED,
      },
    });
  } catch (err) {
    // Roll back so the UI shows a clean "upload failed" rather than a phantom
    // video the user cannot process or replace.
    await storage.delete(key).catch(() => {});
    await prisma.video
      .update({
        where: { id: video.id },
        data: {
          status: VideoStatus.FAILED,
          errorMessage: err instanceof Error ? err.message.slice(0, 500) : 'Upload failed',
        },
      })
      .catch(() => {});

    if (err instanceof AppError) throw err;
    throw new AppError('upload_failed', `The upload did not complete: ${(err as Error).message}`, {
      action: 'Check your connection and try again.',
      cause: err,
    });
  }
}, { rateLimit: 'upload' });
