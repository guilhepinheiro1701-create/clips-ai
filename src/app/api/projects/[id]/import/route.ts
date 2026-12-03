/**
 * Import a video from a URL.
 *
 * Two routes in. A link to a media file is fetched directly, through the
 * SSRF-guarded fetch that resolves DNS and refuses private address ranges. A
 * link to a video platform is not a file at all — it is a page describing
 * streams — so it goes to yt-dlp instead, which is only ever pointed at an
 * allowlisted set of hosts precisely because it does its own resolving and
 * would otherwise walk past that guard.
 */
import { Readable } from 'node:stream';
import { open } from 'node:fs/promises';
import { VideoSource, VideoStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { AppError, errors } from '@/lib/errors';
import { hostLimits, type HostLimits } from '@/lib/limits';
import { getStorage, storageKeys } from '@/storage';
import { importUrlSchema } from '@/lib/validation';
import { filenameFromUrl, safeFetch } from '@/lib/url';
import { requireOwnedProject } from '@/services/projects';
import {
  downloadRemoteVideo,
  isSupportedPlatform,
  probeRemoteVideo,
  platformFor,
  YtDlpError,
  ytDlpImpersonation,
  ytDlpStatus,
} from '@/video/ytdlp';
import { sniffVideoMagic, validateUploadMetadata } from '@/services/video';
import { parseVodUrl, VOD_PLATFORM_LABELS, type VodRef } from '@/vod/url';
import { probeVodSource } from '@/vod/source';
import { KickVodError } from '@/vod/kick-vod';
import { newVodState } from '@/vod/state';
import type { VodMode } from '@/vod/types';
import { usageService } from '@/services/usage';

export const runtime = 'nodejs';
export const maxDuration = 600;

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const project = await requireOwnedProject(params.id, user.id);
  const { url, filename: requestedName, vodMode } = await parseBody(req, importUrlSchema);

  const limits = hostLimits();

  // A Twitch or Kick VOD is not downloaded here: it is hours long, and only
  // its best moments are ever needed. Its metadata is read and the worker
  // takes it from there (src/workers/vod.ts).
  const vod = parseVodUrl(url);
  if (vod) return importVod({ ref: vod, mode: vodMode ?? 'shorts', project });

  if (isSupportedPlatform(url)) {
    return importFromPlatform({ url, project, user, limits });
  }

  const maxBytes = limits.maxUploadBytes;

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
      guarded.destroy(new AppError('file_too_large', 'The remote file exceeded UPLOAD_LIMIT_BYTES.'));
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

/**
 * Bring in a video from YouTube and the other platforms yt-dlp handles.
 *
 * Metadata is read before anything is downloaded, so a video that is too long
 * costs a second rather than a gigabyte. The file lands in a temp
 * directory first: storage should only ever see a complete, sniffed file.
 */
async function importFromPlatform({
  url,
  project,
  user,
  limits,
}: {
  url: string;
  project: { id: string };
  user: { id: string };
  limits: HostLimits;
}) {
  const platform = platformFor(url) ?? 'that site';

  const ytdlp = await ytDlpStatus();
  if (!ytdlp.version) {
    // Say where it looked: "not installed" on a machine where it is installed
    // is useless, while a list of places checked points at the gap.
    const looked = [...new Set(ytdlp.tried.map((t) => t.via))].join(', ');
    throw new AppError(
      'importer_unavailable',
      `Importing from ${platform} needs yt-dlp, and ClipForge could not run it. Looked in: ${looked}.`,
      {
        action:
          'Install it with pip install -U yt-dlp or winget install yt-dlp.yt-dlp — it is picked up within ' +
          'seconds, no restart. If it is installed somewhere else, put its full path in .env as YTDLP_PATH ' +
          'and restart ClipForge. Settings → Server capabilities shows what was found. ' +
          'Until then you can upload the file directly.',
      },
    );
  }

  const info = await probeRemoteVideo(url).catch((err) => {
    throw asAppError(err, platform);
  });

  if (info.durationSec > limits.maxVideoDurationSec) {
    throw new AppError(
      'file_too_large',
      `That video is ${Math.round(info.durationSec / 60)} minutes long; SOURCE_LIMIT_SEC in .env allows up to ${Math.round(limits.maxVideoDurationSec / 60)}.`,
      { action: 'Trim it before importing, or raise SOURCE_LIMIT_SEC (0 = no limit).' },
    );
  }

  const maxBytes = limits.maxUploadBytes;
  if (info.filesizeBytes && info.filesizeBytes > maxBytes) {
    throw new AppError(
      'file_too_large',
      'That video is larger than UPLOAD_LIMIT_BYTES in .env allows.',
      { action: 'Raise UPLOAD_LIMIT_BYTES (0 = no limit), or download and trim it first.' },
    );
  }

  const filename = `${sanitiseTitle(info.title)}.mp4`;
  const storage = getStorage();
  const key = storageKeys.video(user.id, project.id, filename);

  const video = await prisma.video.upsert({
    where: { projectId: project.id },
    create: {
      projectId: project.id,
      status: VideoStatus.UPLOADING,
      source: VideoSource.URL,
      sourceUrl: info.webpageUrl.slice(0, 2048),
      originalName: filename,
      mimeType: 'video/mp4',
      storageKey: key,
      sizeBytes: BigInt(0),
      durationSec: info.durationSec,
    },
    update: {
      status: VideoStatus.UPLOADING,
      source: VideoSource.URL,
      sourceUrl: info.webpageUrl.slice(0, 2048),
      originalName: filename,
      mimeType: 'video/mp4',
      storageKey: key,
      sizeBytes: BigInt(0),
      audioKey: null,
      posterKey: null,
      errorMessage: null,
      durationSec: info.durationSec,
    },
  });

  let downloaded: Awaited<ReturnType<typeof downloadRemoteVideo>> | null = null;
  try {
    downloaded = await downloadRemoteVideo(url, { maxBytes });

    // The same check the direct importer makes: whatever arrived has to be a
    // video container before it is allowed into storage.
    const handle = await open(downloaded.path, 'r');
    const header = Buffer.alloc(64);
    await handle.read(header, 0, 64, 0);
    await handle.close();
    if (!sniffVideoMagic(header)) {
      throw new AppError('invalid_format', 'The download did not produce a recognised video file.');
    }

    const stored = await storage.putFile(key, downloaded.path, 'video/mp4');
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
      source: {
        platform: info.extractor,
        title: info.title,
        uploader: info.uploader,
        durationSec: info.durationSec,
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
    throw asAppError(err, platform);
  } finally {
    await downloaded?.cleanup();
  }
}

/** The longest broadcast the stream scan takes on. */
const MAX_VOD_SEC = 24 * 60 * 60;

async function importVod({ ref, mode, project }: { ref: VodRef; mode: VodMode; project: { id: string } }) {
  const platform = VOD_PLATFORM_LABELS[ref.platform];
  const ytdlp = await ytDlpStatus();
  if (!ytdlp.version) {
    const looked = [...new Set(ytdlp.tried.map((t) => t.via))].join(', ');
    throw new AppError(
      'importer_unavailable',
      `Reading a ${platform} VOD needs yt-dlp, and ClipForge could not run it. Looked in: ${looked}.`,
      { action: 'Install it with pip install -U "yt-dlp[default,curl-cffi]" or winget install yt-dlp.yt-dlp. Settings → Server capabilities shows what was found.' },
    );
  }

  const info = await probeVodSource(ref).catch(async (err) => {
    // Kick refuses yt-dlp unless it can pass for a browser; say so rather
    // than a bare "download failed".
    if (ref.platform === 'kick' && (await ytDlpImpersonation()) === false) {
      throw new AppError('importer_unavailable', 'Kick refused the request: yt-dlp here cannot impersonate a browser, which Kick requires.', {
        action: 'Install yt-dlp with its curl-cffi extra (pip install -U "yt-dlp[default,curl-cffi]") or use the standalone yt-dlp.exe, then try again.',
      });
    }
    throw asAppError(err, platform);
  });
  if (!info.durationSec) {
    throw new AppError('validation_error', `${platform} did not say how long this VOD is — it may still be live.`, {
      action: 'Wait for the stream to end and the VOD to finish processing, then try again.',
    });
  }
  if (info.durationSec > MAX_VOD_SEC) {
    throw new AppError('file_too_large', `That VOD is ${Math.round(info.durationSec / 3600)} hours long; ClipForge reads up to ${MAX_VOD_SEC / 3600}.`);
  }

  const state = newVodState(info, mode);
  const name = `${sanitiseTitle(info.title)}.mp4`;
  const data = {
    status: VideoStatus.PENDING,
    source: VideoSource.VOD,
    sourceUrl: info.url.slice(0, 2048),
    originalName: name,
    mimeType: 'video/mp4',
    storageKey: null,
    sizeBytes: BigInt(0),
    durationSec: 0,
    audioKey: null,
    posterKey: null,
    previewKey: null,
    errorMessage: null,
    vod: state as unknown as object,
  };
  const video = await prisma.video.upsert({
    where: { projectId: project.id },
    create: { projectId: project.id, ...data },
    update: data,
  });

  return json({
    video: { id: video.id, originalName: name, sizeBytes: 0, status: video.status },
    source: {
      platform,
      title: info.title,
      uploader: info.channel,
      durationSec: info.durationSec,
      chapters: info.chapters.length,
      mode,
    },
  });
}

/** yt-dlp's failure reasons, turned into something a user can act on. */
function asAppError(err: unknown, platform: string): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof KickVodError) {
    return new AppError(err.status === 404 ? 'not_found' : 'upload_failed', `${platform} import failed: ${err.message}`, {
      cause: err,
      action:
        err.status === 404
          ? 'Check that the VOD still exists and is public, then paste its link again.'
          : err.blocked
            ? 'Kick\'s bot protection refused every way of asking, including yt-dlp\'s browser impersonation. Check that the Python ClipForge uses has it: run  yt-dlp --list-impersonate-targets  and look for targets marked available (not "unavailable"). If none are, reinstall with  pip install -U "yt-dlp[default,curl-cffi]"  in that same Python, restart ClipForge and try again.'
            : /Cloudflare|did not answer|impersonat/i.test(err.message)
            ? 'Kick is turning requests away: install yt-dlp with its curl-cffi extra (pip install -U "yt-dlp[default,curl-cffi]") so ClipForge can reach it like a browser, then try again.'
            : 'Kick answered, but not with this VOD. Check the VOD is public and finished processing; if it is, the message above lists what Kick sent back — share it so the importer can follow Kick\'s change.',
    });
  }
  if (err instanceof YtDlpError) {
    switch (err.code) {
      case 'blocked':
        return new AppError('upload_failed', err.message, {
          action:
            'YouTube wants a signed-in browser. In Settings > YouTube cookies, add a cookies.txt exported from a browser signed in to YouTube, then paste the link again. Uploading the file directly always works.',
        });
      case 'private':
        return new AppError('validation_error', err.message, {
          action: 'Only public videos can be imported. Upload the file directly instead.',
        });
      case 'unavailable_video':
        return new AppError('not_found', err.message, { action: 'Check the link and try again.' });
      case 'unsupported':
        return new AppError('validation_error', err.message, {
          action: 'Paste a link to a single video, or upload the file directly.',
        });
      case 'unavailable':
        return new AppError('importer_unavailable', err.message, {
          action: 'Install yt-dlp and restart ClipForge.',
        });
      default:
        return new AppError('upload_failed', `${platform} import failed: ${err.message}`, { cause: err });
    }
  }
  return new AppError('upload_failed', `The import did not complete: ${(err as Error).message}`, { cause: err });
}

/** A filename from a video title: readable, and safe on every filesystem. */
function sanitiseTitle(title: string): string {
  const cleaned = title
    .normalize('NFKD')
    .replace(/[^\w\s.-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  return cleaned || 'imported-video';
}
