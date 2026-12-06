/**
 * VideoService — everything that touches the source media file.
 */
import 'server-only';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { VideoStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { hostLimits } from '@/lib/limits';
import { getStorage, storageKeys } from '@/storage';
import { createPreviewProxy, extractAudio, extractFrame, hasFfmpeg, probeMedia } from '@/video/ffmpeg';
import { CommandCancelledError } from '@/video/process';
import type { MediaProbe } from '@/types';

export const ALLOWED_VIDEO_MIME = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-matroska',
  'video/webm',
  'video/x-msvideo',
  'video/x-m4v',
  'video/mpeg',
  'video/3gpp',
  'application/octet-stream', // browsers sometimes send this for .mkv
]);

export const ALLOWED_VIDEO_EXT = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.mpeg', '.mpg', '.3gp']);

/** Magic-byte signatures — the check a Content-Type header cannot fake. */
const MAGIC_SIGNATURES: Array<{ offset: number; bytes: number[]; label: string }> = [
  { offset: 4, bytes: [0x66, 0x74, 0x79, 0x70], label: 'ISO base media (mp4/mov/m4v)' }, // 'ftyp'
  { offset: 0, bytes: [0x1a, 0x45, 0xdf, 0xa3], label: 'Matroska/WebM' },
  { offset: 0, bytes: [0x52, 0x49, 0x46, 0x46], label: 'AVI (RIFF)' },
  { offset: 0, bytes: [0x00, 0x00, 0x01, 0xba], label: 'MPEG program stream' },
  { offset: 0, bytes: [0x00, 0x00, 0x01, 0xb3], label: 'MPEG video' },
  { offset: 0, bytes: [0x46, 0x4c, 0x56, 0x01], label: 'FLV' },
];

export function sniffVideoMagic(header: Buffer): string | null {
  for (const sig of MAGIC_SIGNATURES) {
    if (header.length < sig.offset + sig.bytes.length) continue;
    let match = true;
    for (let i = 0; i < sig.bytes.length; i++) {
      if (header[sig.offset + i] !== sig.bytes[i]) {
        match = false;
        break;
      }
    }
    if (match) return sig.label;
  }
  return null;
}

export interface UploadValidation {
  ok: boolean;
  code?: 'invalid_format' | 'file_too_large' | 'upload_failed';
  message?: string;
}

/**
 * Pre-flight validation from metadata alone, before a single byte is stored.
 * The magic-byte check happens after the first chunk arrives.
 */
export function validateUploadMetadata(
  filename: string,
  mimeType: string,
  sizeBytes: number,
  limits: { maxBytes: number },
): UploadValidation {
  const ext = path.extname(filename).toLowerCase();

  if (!ext || !ALLOWED_VIDEO_EXT.has(ext)) {
    return {
      ok: false,
      code: 'invalid_format',
      message: `"${ext || filename}" is not a supported video format. Use MP4, MOV, MKV, WebM or AVI.`,
    };
  }

  if (mimeType && !ALLOWED_VIDEO_MIME.has(mimeType) && !mimeType.startsWith('video/')) {
    return {
      ok: false,
      code: 'invalid_format',
      message: `Content type "${mimeType}" is not a video.`,
    };
  }

  if (sizeBytes <= 0) {
    return { ok: false, code: 'upload_failed', message: 'The file is empty.' };
  }

  if (sizeBytes > limits.maxBytes) {
    const gb = (limits.maxBytes / (1024 * 1024 * 1024)).toFixed(1);
    return {
      ok: false,
      code: 'file_too_large',
      message: `The file is larger than the ${gb} GB limit set by UPLOAD_LIMIT_BYTES.`,
    };
  }

  return { ok: true };
}

export class VideoService {
  /**
   * Probe a stored video and persist its real technical metadata.
   * This is the point where a file that is *named* .mp4 but is not a video
   * gets rejected — ffprobe is the authority, not the extension.
   */
  async validateAndProbe(
    videoId: string,
    options: { signal?: AbortSignal; maxDurationSec?: number } = {},
  ): Promise<MediaProbe> {
    const video = await prisma.video.findUnique({ where: { id: videoId } });
    if (!video?.storageKey) {
      throw new AppError('not_found', 'The video file is missing from storage.');
    }

    if (!(await hasFfmpeg())) {
      throw new AppError(
        'ffmpeg_unavailable',
        'ffmpeg is not installed, so the video cannot be validated.',
        { action: 'Install ffmpeg (or set FFMPEG_PATH) and retry the job.', retryable: true },
      );
    }

    const storage = getStorage();
    const { path: localPath, cleanup } = await storage.toLocalPath(video.storageKey);

    try {
      const probe = await probeMedia(localPath, { signal: options.signal });

      if (!probe.durationSec || probe.durationSec < 1) {
        throw new AppError('invalid_format', 'The file does not contain a readable video stream.', {
          action: 'Re-export the video and upload it again.',
        });
      }

      const maxDuration = options.maxDurationSec ?? hostLimits().maxVideoDurationSec;
      if (probe.durationSec > maxDuration) {
        throw new AppError(
          'video_too_long',
          `The video is ${Math.round(probe.durationSec / 60)} minutes long, above the ${Math.round(maxDuration / 60)} minute limit.`,
          { action: 'Trim the source video, or raise SOURCE_LIMIT_SEC.' },
        );
      }

      if (!probe.hasAudio) {
        throw new AppError('no_audio', 'The video has no audio track, so there is no speech to analyse.', {
          action: 'Upload a version of the video that includes audio.',
        });
      }

      await prisma.video.update({
        where: { id: videoId },
        data: {
          status: VideoStatus.READY,
          durationSec: probe.durationSec,
          width: probe.width,
          height: probe.height,
          fps: probe.fps,
          videoCodec: probe.videoCodec,
          audioCodec: probe.audioCodec,
          hasAudio: probe.hasAudio,
          errorMessage: null,
        },
      });

      return probe;
    } finally {
      await cleanup();
    }
  }

  /** Extract 16 kHz mono audio and store it next to the video. */
  async extractAudio(
    videoId: string,
    options: { signal?: AbortSignal; onProgress?: (f: number) => void } = {},
  ): Promise<string> {
    const video = await prisma.video.findUnique({
      where: { id: videoId },
      include: { project: true },
    });
    if (!video?.storageKey) throw new AppError('not_found', 'The video file is missing from storage.');

    // Already extracted (a resumed job) — reuse it.
    const storage = getStorage();
    if (video.audioKey && (await storage.exists(video.audioKey))) {
      options.onProgress?.(1);
      return video.audioKey;
    }

    const { path: localPath, cleanup } = await storage.toLocalPath(video.storageKey);
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-audio-'));
    const audioPath = path.join(workDir, 'audio.wav');

    try {
      await extractAudio(localPath, audioPath, {
        durationSec: video.durationSec,
        signal: options.signal,
        onProgress: options.onProgress,
      });

      const key = storageKeys.audio(video.project.userId, video.projectId, 'audio.wav');
      await storage.putFile(key, audioPath, 'audio/wav');
      await prisma.video.update({ where: { id: videoId }, data: { audioKey: key } });
      return key;
    } catch (err) {
      if (err instanceof CommandCancelledError) throw err;
      throw new AppError('analysis_failed', `Audio extraction failed: ${(err as Error).message}`, {
        cause: err,
        retryable: true,
      });
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
      await cleanup();
    }
  }

  /**
   * Build the browser preview proxy.
   *
   * Returns null rather than throwing: a missing proxy degrades the editor to
   * the raw source, which is worth far less than failing the whole job over.
   */
  async generatePreview(
    videoId: string,
    options: {
      signal?: AbortSignal;
      onProgress?: (f: number) => void;
      /**
       * Write under a new name rather than over the old proxy — for a source
       * that grew while the editor may still be streaming the old one (which
       * Windows will not let anything replace).
       */
      version?: number;
    } = {},
  ): Promise<string | null> {
    const video = await prisma.video.findUnique({
      where: { id: videoId },
      include: { project: true },
    });
    if (!video?.storageKey) return null;

    const storage = getStorage();
    if (video.previewKey && (await storage.exists(video.previewKey))) {
      options.onProgress?.(1);
      return video.previewKey;
    }

    // A source the browser already plays well (H.264 with AAC, in MP4/MOV,
    // at most 1080p: what a YouTube import is) is its own preview. Encoding a
    // copy of a 40-minute video took 10 to 15 minutes for nothing.
    if (playsInBrowser(video)) {
      await prisma.video.update({ where: { id: videoId }, data: { previewKey: video.storageKey } });
      options.onProgress?.(1);
      return video.storageKey;
    }

    const { path: localPath, cleanup } = await storage.toLocalPath(video.storageKey);
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-preview-'));
    const name = options.version ? previewFilename().replace(/(\.\w+)$/, `-v${options.version}$1`) : previewFilename();
    const outputPath = path.join(workDir, name);

    try {
      await createPreviewProxy(localPath, outputPath, {
        durationSec: video.durationSec,
        signal: options.signal,
        onProgress: options.onProgress,
      });

      const key = storageKeys.video(video.project.userId, video.projectId, name);
      await storage.putFile(key, outputPath, previewContentType());
      await prisma.video.update({ where: { id: videoId }, data: { previewKey: key } });
      return key;
    } catch (err) {
      if (err instanceof CommandCancelledError) throw err;
      return null;
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
      await cleanup();
    }
  }

  /** Grab a poster frame for the project card. */
  async generatePoster(videoId: string, timeSec: number, options: { signal?: AbortSignal } = {}): Promise<string | null> {
    const video = await prisma.video.findUnique({ where: { id: videoId }, include: { project: true } });
    if (!video?.storageKey) return null;

    const storage = getStorage();
    const { path: localPath, cleanup } = await storage.toLocalPath(video.storageKey);
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-poster-'));
    const framePath = path.join(workDir, 'poster.jpg');

    try {
      await extractFrame(localPath, framePath, timeSec, { width: 854, signal: options.signal });
      const key = storageKeys.thumbnail(video.project.userId, video.projectId, 'poster.jpg');
      await storage.putFile(key, framePath, 'image/jpeg');
      await prisma.video.update({ where: { id: videoId }, data: { posterKey: key } });
      return key;
    } catch {
      // A missing poster is cosmetic — never fail the pipeline over it.
      return null;
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
      await cleanup();
    }
  }

  async markFailed(videoId: string, message: string) {
    await prisma.video
      .update({
        where: { id: videoId },
        data: { status: VideoStatus.FAILED, errorMessage: message.slice(0, 1000) },
      })
      .catch(() => {});
  }

  async localFileSize(filePath: string): Promise<number> {
    return (await stat(filePath)).size;
  }
}

/** Whether a stored source can stand in for its own browser preview (see generatePreview). */
export function playsInBrowser(video: {
  storageKey: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
  width: number;
  height: number;
}): boolean {
  if (env.PREVIEW_CODEC === 'vp9' || !video.storageKey) return false;
  return (
    video.videoCodec === 'h264' &&
    (video.audioCodec === 'aac' || video.audioCodec === null) &&
    /\.(mp4|m4v|mov)$/i.test(video.storageKey) &&
    Math.max(video.width, video.height) <= 1920 &&
    Math.min(video.width, video.height) <= 1080
  );
}

/** Container for the preview proxy, matching the configured codec. */
export function previewFilename(): string {
  return env.PREVIEW_CODEC === 'vp9' ? 'preview.webm' : 'preview.mp4';
}

export function previewContentType(): string {
  return env.PREVIEW_CODEC === 'vp9' ? 'video/webm' : 'video/mp4';
}

export const videoService = new VideoService();
