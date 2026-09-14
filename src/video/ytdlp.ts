/**
 * Importing from a video platform, via yt-dlp.
 *
 * The plain URL importer fetches a file over HTTP. A YouTube page is not a
 * file — it is a page that describes streams — so bringing one in needs an
 * extractor. yt-dlp is the one everything uses; this wraps it.
 *
 * Three things here are load-bearing rather than incidental:
 *
 *   - **A host allowlist.** The direct importer resolves DNS and refuses
 *     private address ranges, because a URL the user controls must not become
 *     a way to make the server fetch its own network. yt-dlp does its own
 *     resolving and would walk straight past that, so it is only ever pointed
 *     at hosts on this list.
 *   - **Metadata before bytes.** A 4-hour stream is rejected in a second from
 *     its metadata rather than after a gigabyte of download.
 *   - **`--no-playlist`.** A link copied from a playlist carries the list id,
 *     and without this one paste downloads two hundred videos.
 */
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { env } from '@/lib/env';
import { runCommand, CommandError } from './process';

/** Platforms yt-dlp may be pointed at. */
const SUPPORTED_HOSTS = [
  'youtube.com', 'youtu.be', 'youtube-nocookie.com',
  'vimeo.com', 'dailymotion.com', 'twitch.tv',
  'tiktok.com', 'instagram.com', 'facebook.com',
  'twitter.com', 'x.com', 'reddit.com', 'soundcloud.com',
];

export function platformFor(rawUrl: string): string | null {
  let host: string;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    host = parsed.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
  return SUPPORTED_HOSTS.find((h) => host === h || host.endsWith(`.${h}`)) ?? null;
}

export const isSupportedPlatform = (url: string): boolean => platformFor(url) !== null;

export interface RemoteVideoInfo {
  title: string;
  durationSec: number;
  /** yt-dlp's own name for the site it matched. */
  extractor: string;
  uploader: string | null;
  /** What yt-dlp expects to download, when it knows. */
  filesizeBytes: number | null;
  thumbnailUrl: string | null;
  webpageUrl: string;
}

export class YtDlpError extends Error {
  constructor(
    message: string,
    readonly code: 'unavailable' | 'unsupported' | 'unavailable_video' | 'private' | 'failed',
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'YtDlpError';
  }
}

const BASE_ARGS = [
  '--no-playlist',
  '--no-warnings',
  '--no-progress',
  // Never read a user config that could change any of the above.
  // (--no-call-home is deprecated in current yt-dlp and warns when passed.)
  '--ignore-config',
];

/** Is yt-dlp installed and runnable? Cached — it does not change mid-process. */
let availability: Promise<string | null> | null = null;
export function ytDlpVersion(force = false): Promise<string | null> {
  if (force) availability = null;
  availability ??= runCommand(env.YTDLP_PATH, ['--version'], { timeoutMs: 15_000 })
    .then((r) => r.stdout.trim() || 'unknown')
    .catch(() => null);
  return availability;
}

function explain(err: unknown, url: string): YtDlpError {
  const text = err instanceof CommandError ? `${err.stderr}` : `${(err as Error)?.message ?? err}`;
  const lower = text.toLowerCase();

  if (lower.includes('private video') || lower.includes('members-only') || lower.includes('sign in')) {
    return new YtDlpError('That video is private or needs an account to watch.', 'private', text);
  }
  if (lower.includes('video unavailable') || lower.includes('removed') || lower.includes('does not exist')) {
    return new YtDlpError('That video is not available.', 'unavailable_video', text);
  }
  if (lower.includes('unsupported url')) {
    return new YtDlpError(`Nothing downloadable was found at ${url}.`, 'unsupported', text);
  }
  return new YtDlpError('The download failed.', 'failed', text);
}

/** Read the video's metadata without downloading it. */
export async function probeRemoteVideo(
  url: string,
  options: { signal?: AbortSignal } = {},
): Promise<RemoteVideoInfo> {
  if (!isSupportedPlatform(url)) {
    throw new YtDlpError('That site is not one ClipForge can import from.', 'unsupported');
  }
  if (!(await ytDlpVersion())) {
    throw new YtDlpError('yt-dlp is not installed on this machine.', 'unavailable');
  }

  let stdout: string;
  try {
    ({ stdout } = await runCommand(
      env.YTDLP_PATH,
      [...BASE_ARGS, '--dump-single-json', '--skip-download', url],
      { signal: options.signal, timeoutMs: 90_000 },
    ));
  } catch (err) {
    throw explain(err, url);
  }

  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    throw new YtDlpError('yt-dlp returned something that was not video metadata.', 'failed', stdout.slice(0, 400));
  }

  // A playlist slipped through despite --no-playlist: take the first entry.
  const entries = raw.entries as Array<Record<string, unknown>> | undefined;
  const info = Array.isArray(entries) && entries.length ? entries[0] : raw;

  const number = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

  return {
    title: text(info.title) ?? 'Imported video',
    durationSec: Math.max(0, Math.round(number(info.duration) ?? 0)),
    extractor: text(info.extractor_key) ?? text(info.extractor) ?? 'unknown',
    uploader: text(info.uploader) ?? text(info.channel),
    filesizeBytes: number(info.filesize) ?? number(info.filesize_approx),
    thumbnailUrl: text(info.thumbnail),
    webpageUrl: text(info.webpage_url) ?? url,
  };
}

export interface DownloadOptions {
  maxBytes: number;
  signal?: AbortSignal;
  /** 0-1, from yt-dlp's own reporting. */
  onProgress?: (fraction: number) => void;
  timeoutMs?: number;
}

export interface DownloadedVideo {
  path: string;
  sizeBytes: number;
  filename: string;
  /** Call when the file has been copied somewhere durable. */
  cleanup: () => Promise<void>;
}

/**
 * Fetch the video to a temporary file.
 *
 * The format selector asks for a single mp4 the rest of the pipeline can read
 * without a remux, falling back to "whatever exists" so an odd source still
 * imports. Height is capped at 1080 because the output is a vertical short —
 * a 4K source costs bandwidth and disk for detail no viewer will ever see.
 */
export async function downloadRemoteVideo(
  url: string,
  options: DownloadOptions,
): Promise<DownloadedVideo> {
  if (!isSupportedPlatform(url)) {
    throw new YtDlpError('That site is not one ClipForge can import from.', 'unsupported');
  }

  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-ytdlp-'));
  const cleanup = async () => {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  };

  const args = [
    ...BASE_ARGS.filter((a) => a !== '--no-progress'),
    '--newline',
    '--progress',
    '--ffmpeg-location', env.FFMPEG_PATH,
    '--max-filesize', String(options.maxBytes),
    '-f', 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b',
    '--merge-output-format', 'mp4',
    '-o', path.join(dir, 'source.%(ext)s'),
    url,
  ];

  try {
    await runCommand(env.YTDLP_PATH, args, {
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? 30 * 60 * 1000,
      onStdout: (chunk) => {
        // `[download]  42.3% of 12.34MiB at ...`
        for (const match of chunk.matchAll(/\[download\]\s+([\d.]+)%/g)) {
          const percent = Number(match[1]);
          if (Number.isFinite(percent)) options.onProgress?.(Math.min(1, percent / 100));
        }
      },
    });
  } catch (err) {
    await cleanup();
    throw explain(err, url);
  }

  const files = (await readdir(dir)).filter((f) => !f.endsWith('.part'));
  if (!files.length) {
    await cleanup();
    // yt-dlp exits 0 when it skips a file for being over --max-filesize.
    throw new YtDlpError(
      'The video is larger than your plan allows, so nothing was downloaded.',
      'failed',
    );
  }

  // The merged output when there is one, otherwise the largest piece.
  const sized = await Promise.all(
    files.map(async (name) => ({ name, size: (await stat(path.join(dir, name))).size })),
  );
  sized.sort((a, b) => b.size - a.size);
  const chosen = sized[0];

  if (chosen.size > options.maxBytes) {
    await cleanup();
    throw new YtDlpError('The downloaded video is larger than your plan allows.', 'failed');
  }

  return {
    path: path.join(dir, chosen.name),
    sizeBytes: chosen.size,
    filename: chosen.name,
    cleanup,
  };
}
