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
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { env } from '@/lib/env';
import { runCommand, CommandError } from './process';
import { ffmpegLocationFor, ytDlpCandidates, type Invocation } from './locate';
import { cookieArgs } from './cookies';

/** Platforms yt-dlp may be pointed at. */
const SUPPORTED_HOSTS = [
  'youtube.com', 'youtu.be', 'youtube-nocookie.com',
  'vimeo.com', 'dailymotion.com', 'twitch.tv', 'kick.com',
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

/**
 * `--proxy` for a YouTube link when YTDLP_YOUTUBE_PROXY is set: on the owner's
 * Umbrel that is scripts/youtube-ipv6-proxy.mjs, because YouTube refuses the
 * home's IPv4 address and app containers have no IPv6. Other sites go direct.
 */
export function youtubeProxyArgs(url: string): string[] {
  const platform = platformFor(url);
  const youtube = platform === 'youtube.com' || platform === 'youtu.be' || platform === 'youtube-nocookie.com';
  return youtube && env.YTDLP_YOUTUBE_PROXY ? ['--proxy', env.YTDLP_YOUTUBE_PROXY] : [];
}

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
    readonly code: 'unavailable' | 'unsupported' | 'unavailable_video' | 'private' | 'blocked' | 'failed',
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

export interface YtDlpStatus {
  /** yt-dlp's own version string, or null if no candidate ran. */
  version: string | null;
  invocation: Invocation | null;
  /** What was tried and why each failed — shown when nothing worked. */
  tried: Array<{ via: string; command: string; error: string }>;
}

/**
 * How long a "not found" answer is trusted. A found yt-dlp is kept for the
 * life of the process; a missing one is looked for again shortly, so
 * installing it while ClipForge runs works without a restart.
 */
const NEGATIVE_TTL_MS = 15_000;

/**
 * The first `--version` of yt-dlp.exe can be slow on Windows: it is a bundled
 * executable that unpacks itself, and antivirus scans it on first launch.
 * Fifteen seconds was not always enough.
 */
const PROBE_TIMEOUT_MS = 60_000;

/** The last lookup, and once it has settled, whether it found anything. */
let cached: { at: number; status: Promise<YtDlpStatus>; found?: boolean } | null = null;

async function probe(): Promise<YtDlpStatus> {
  const tried: YtDlpStatus['tried'] = [];
  for (const inv of ytDlpCandidates(env.YTDLP_PATH)) {
    try {
      const { stdout } = await runCommand(inv.command, [...inv.prefix, '--version'], { timeoutMs: PROBE_TIMEOUT_MS });
      const version = stdout.trim().split(/\r?\n/).pop()?.trim() || 'unknown';
      return { version, invocation: inv, tried };
    } catch (err) {
      tried.push({ via: inv.via, command: [inv.command, ...inv.prefix].join(' '), error: (err as Error).message.slice(0, 200) });
    }
  }
  return { version: null, invocation: null, tried };
}

/** Where yt-dlp is and which version, looking again if it was missing. */
export function ytDlpStatus(force = false): Promise<YtDlpStatus> {
  const expired = cached?.found === false && Date.now() - cached.at > NEGATIVE_TTL_MS;
  if (!cached || force || expired) {
    const entry: NonNullable<typeof cached> = { at: Date.now(), status: probe() };
    void entry.status.then((s) => {
      entry.found = Boolean(s.version);
    });
    cached = entry;
  }
  return cached.status;
}

/** Is yt-dlp installed and runnable? Returns its version, or null. */
export async function ytDlpVersion(force = false): Promise<string | null> {
  return (await ytDlpStatus(force)).version;
}

let impersonation: Promise<boolean | null> | null = null;

/**
 * Can this yt-dlp impersonate a browser's TLS handshake? Kick is behind
 * Cloudflare and refuses yt-dlp without it (yt-dlp needs curl-cffi
 * installed alongside; the standalone .exe ships with it). Null when yt-dlp
 * is missing or too old to say.
 */
export function ytDlpImpersonation(): Promise<boolean | null> {
  impersonation ??= (async () => {
    const status = await ytDlpStatus();
    if (!status.invocation) return null;
    try {
      const { stdout } = await runCommand(
        status.invocation.command,
        [...status.invocation.prefix, '--ignore-config', '--list-impersonate-targets'],
        { timeoutMs: PROBE_TIMEOUT_MS },
      );
      const rows = stdout.split(/\r?\n/).filter((l) => /curl_cffi|requests|urllib/i.test(l));
      if (!rows.length) return null;
      return rows.some((l) => !/unavailable/i.test(l));
    } catch {
      return null;
    }
  })();
  const pending = impersonation;
  // A "no" is looked at again later: installing curl-cffi needs no restart.
  void pending.then((v) => {
    if (v !== true) setTimeout(() => { if (impersonation === pending) impersonation = null; }, NEGATIVE_TTL_MS).unref?.();
  });
  return pending;
}

/**
 * ClipForge's yt-dlp plugins (vendor/yt-dlp-plugins): today, a fix for Kick
 * VODs, whose ids Kick changed in 2026 in a way yt-dlp's own extractor does
 * not follow yet. Passed with --plugin-dirs, only for the sites they fix, and
 * only to a yt-dlp that knows the option (2025 onward) — an older one would
 * reject the whole command.
 */
const PLUGIN_HOSTS = /(^|\.)kick\.com$/i;
let pluginSupport: Promise<boolean> | null = null;

export function ytDlpPluginDir(): string {
  return process.env.YTDLP_PLUGIN_DIR || path.join(process.cwd(), 'vendor', 'yt-dlp-plugins');
}

async function pluginArgs(url: string): Promise<string[]> {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return [];
  }
  if (!PLUGIN_HOSTS.test(host)) return [];
  const dir = ytDlpPluginDir();
  if (!existsSync(dir)) return [];
  pluginSupport ??= (async () => {
    const status = await ytDlpStatus();
    if (!status.invocation) return false;
    try {
      const { stdout } = await runCommand(status.invocation.command, [...status.invocation.prefix, '--ignore-config', '--help'], {
        timeoutMs: PROBE_TIMEOUT_MS,
      });
      return stdout.includes('--plugin-dirs');
    } catch {
      return false;
    }
  })();
  return (await pluginSupport) ? ['--plugin-dirs', dir] : [];
}

/** The yt-dlp to run, or a clear error saying what was tried. */
async function invocation(): Promise<Invocation> {
  const status = await ytDlpStatus();
  if (!status.invocation) {
    throw new YtDlpError('yt-dlp is not installed on this machine.', 'unavailable', describeTried(status.tried));
  }
  return status.invocation;
}

export function describeTried(tried: YtDlpStatus['tried']): string {
  return tried.map((t) => `${t.via}: ${t.command} — ${t.error}`).join('\n');
}

export function explain(err: unknown, url: string): YtDlpError {
  const text = err instanceof CommandError ? `${err.stderr}` : `${(err as Error)?.message ?? err}`;
  // Only yt-dlp's ERROR lines say why it failed; its warnings mention
  // signing in and missing formats on runs that go on to work.
  const errorLines = text
    .split(/\r?\n/)
    .filter((l) => /ERROR:/.test(l))
    .join('\n');
  const lower = (errorLines || text).toLowerCase();

  // YouTube refusing this connection, not the video being private: it says
  // "Sign in to confirm you're not a bot" about public videos too.
  if (/not a bot|too many requests|http error 429/.test(lower)) {
    return new YtDlpError(
      cookieArgs().length
        ? 'YouTube is refusing this server ("confirm you\'re not a bot"), even with the cookies in Settings.'
        : 'YouTube is refusing this server ("confirm you\'re not a bot"). The video itself may be public.',
      'blocked',
      text,
    );
  }
  if (lower.includes('private video') || lower.includes('members-only') || lower.includes('sign in')) {
    return new YtDlpError('That video is private or needs an account to watch.', 'private', text);
  }
  if (lower.includes('video unavailable') || lower.includes('removed') || lower.includes('does not exist')) {
    return new YtDlpError('That video is not available.', 'unavailable_video', text);
  }
  if (lower.includes('unsupported url')) {
    return new YtDlpError(`Nothing downloadable was found at ${url}.`, 'unsupported', text);
  }
  // yt-dlp's own last ERROR line says what went wrong ("HTTP Error 403",
  // "Unable to download JSON metadata"); "the download failed" alone does not.
  const reason = text
    .split(/\r?\n/)
    .reverse()
    .find((l) => /ERROR:/.test(l))
    ?.replace(/^.*?ERROR:\s*(\[[^\]]+\]\s*)?/, '')
    .trim();
  return new YtDlpError(reason ? `The download failed: ${reason.slice(0, 240)}` : 'The download failed.', 'failed', text);
}

/**
 * yt-dlp's full metadata for a link, as JSON, without downloading anything.
 * The VOD importer reads chapters and the broadcast's start time out of it.
 */
export async function fetchRemoteMetadata(
  url: string,
  options: { signal?: AbortSignal; args?: string[] } = {},
): Promise<Record<string, unknown>> {
  if (!isSupportedPlatform(url)) {
    throw new YtDlpError('That site is not one ClipForge can import from.', 'unsupported');
  }
  const ytdlp = await invocation();

  let stdout: string;
  try {
    ({ stdout } = await runCommand(
      ytdlp.command,
      [...ytdlp.prefix, ...BASE_ARGS, ...cookieArgs(), ...youtubeProxyArgs(url), ...(await pluginArgs(url)), ...(options.args ?? []), '--dump-single-json', '--skip-download', url],
      { signal: options.signal, timeoutMs: 90_000 },
    ));
  } catch (err) {
    throw explain(err, url);
  }

  try {
    return JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    throw new YtDlpError('yt-dlp returned something that was not video metadata.', 'failed', stdout.slice(0, 400));
  }
}

/**
 * Run yt-dlp with ClipForge's fixed base arguments and a real ffmpeg path.
 * For callers that need a download other than "the whole video as mp4" —
 * the VOD scan and the VOD sections.
 */
export async function runYtDlp(
  url: string,
  args: string[],
  options: { signal?: AbortSignal; timeoutMs?: number; onStdout?: (chunk: string) => void; cwd?: string } = {},
): Promise<void> {
  if (!isSupportedPlatform(url)) {
    throw new YtDlpError('That site is not one ClipForge can import from.', 'unsupported');
  }
  const ytdlp = await invocation();
  const full = [
    ...BASE_ARGS.filter((a) => a !== '--no-progress'),
    ...cookieArgs(),
    ...youtubeProxyArgs(url),
    ...(await pluginArgs(url)),
    '--newline',
    '--progress',
    ...((loc) => (loc ? ['--ffmpeg-location', loc] : []))(ffmpegLocationFor(env.FFMPEG_PATH)),
    ...args,
    url,
  ];
  try {
    await runCommand(ytdlp.command, [...ytdlp.prefix, ...full], {
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? 60 * 60 * 1000,
      onStdout: options.onStdout,
      cwd: options.cwd,
    });
  } catch (err) {
    throw explain(err, url);
  }
}

/** Read the video's metadata without downloading it. */
export async function probeRemoteVideo(
  url: string,
  options: { signal?: AbortSignal } = {},
): Promise<RemoteVideoInfo> {
  const raw = await fetchRemoteMetadata(url, options);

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

  const ytdlp = await invocation();
  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-ytdlp-'));
  const cleanup = async () => {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  };

  const args = [
    ...BASE_ARGS.filter((a) => a !== '--no-progress'),
    ...cookieArgs(),
    ...youtubeProxyArgs(url),
    '--newline',
    '--progress',
    // Only a real path: see ffmpegLocationFor for what a bare name does.
    ...((loc) => (loc ? ['--ffmpeg-location', loc] : []))(ffmpegLocationFor(env.FFMPEG_PATH)),
    ...(options.maxBytes < Number.MAX_SAFE_INTEGER ? ['--max-filesize', String(options.maxBytes)] : []),
    // H.264 first: the browser plays it as it is, so the source is its own
    // editor preview (services/video.ts) and nothing has to be re-encoded.
    '-f', 'bv*[height<=1080][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b',
    '--merge-output-format', 'mp4',
    '-o', path.join(dir, 'source.%(ext)s'),
    url,
  ];

  try {
    await runCommand(ytdlp.command, [...ytdlp.prefix, ...args], {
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
      'The video is larger than UPLOAD_LIMIT_BYTES allows, so nothing was downloaded.',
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
    throw new YtDlpError('The downloaded video is larger than UPLOAD_LIMIT_BYTES allows.', 'failed');
  }

  return {
    path: path.join(dir, chosen.name),
    sizeBytes: chosen.size,
    filename: chosen.name,
    cleanup,
  };
}
