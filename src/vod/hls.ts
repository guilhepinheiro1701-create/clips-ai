/**
 * Reading an HLS VOD directly, without yt-dlp.
 *
 * Used where yt-dlp cannot get at a VOD (Kick, since its 2026 change to VOD
 * ids — yt-dlp's extractor still calls an endpoint that now answers 404).
 * The VOD is a master playlist of renditions, each a media playlist of
 * two-to-six-second segments. Knowing every segment's length is what makes
 * this cheap: a section of the broadcast is fetched as exactly the segments
 * that cover it, written into a small local playlist, and handed to ffmpeg,
 * which downloads those and nothing else.
 *
 * Ads. Kick can splice ad segments into a VOD playlist. Left in, they would
 * shift every timestamp after them — and the whole stream algorithm lines
 * chat up with the video by time. Ads are served from somewhere other than
 * the broadcast's own segments, so the segments that do not share the
 * broadcast's location are dropped before anything is timed.
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '@/lib/env';
import { runCommand, type RunOptions } from '@/video/process';

export interface HlsVariant {
  url: string;
  bandwidth: number | null;
  height: number | null;
  name: string | null;
}

export interface HlsSegment {
  url: string;
  duration: number;
  /** Seconds from the start of the broadcast (ads excluded). */
  start: number;
  /** A discontinuity tag came before this segment in the original playlist. */
  discontinuity: boolean;
}

export interface HlsMedia {
  /** Tags that apply to every segment: an init section (fMP4), an encryption key. */
  header: string[];
  segments: HlsSegment[];
  durationSec: number;
  /** Seconds of segments dropped as ads. */
  droppedSec: number;
}

const attr = (line: string, name: string): string | null => {
  const m = new RegExp(`(?:^|[:,])${name}=("([^"]*)"|[^,]*)`).exec(line);
  return m ? (m[2] ?? m[1]) : null;
};

export function isMasterPlaylist(text: string): boolean {
  return /#EXT-X-STREAM-INF/.test(text);
}

export function parseMaster(text: string, baseUrl: string): HlsVariant[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const variants: HlsVariant[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    const uri = lines.slice(i + 1).find((l) => l && !l.startsWith('#'));
    if (!uri) continue;
    const res = attr(lines[i], 'RESOLUTION');
    const height = res && /x(\d+)/.test(res) ? Number(/x(\d+)/.exec(res)![1]) : null;
    const bw = Number(attr(lines[i], 'AVERAGE-BANDWIDTH') ?? attr(lines[i], 'BANDWIDTH'));
    variants.push({
      url: new URL(uri, baseUrl).toString(),
      bandwidth: Number.isFinite(bw) && bw > 0 ? bw : null,
      height,
      name: attr(lines[i], 'NAME') ?? attr(lines[i], 'VIDEO'),
    });
  }
  return variants;
}

/** Where a segment lives, without its file name — what tells broadcast segments from ads. */
function locationOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname.slice(0, u.pathname.lastIndexOf('/'))}`;
  } catch {
    return url;
  }
}

export function parseMedia(text: string, baseUrl: string): HlsMedia {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const header: string[] = [];
  const raw: Array<{ url: string; duration: number; discontinuity: boolean }> = [];
  let duration: number | null = null;
  let discontinuity = false;
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) {
      duration = Number.parseFloat(line.slice(8));
    } else if (line === '#EXT-X-DISCONTINUITY') {
      discontinuity = true;
    } else if (line.startsWith('#EXT-X-MAP') || line.startsWith('#EXT-X-KEY')) {
      // Absolute URIs, so the playlist can be written somewhere else.
      const uri = attr(line, 'URI');
      const fixed = uri ? line.replace(`"${uri}"`, `"${new URL(uri, baseUrl).toString()}"`) : line;
      if (!header.includes(fixed)) header.push(fixed);
    } else if (!line.startsWith('#') && duration !== null) {
      raw.push({ url: new URL(line, baseUrl).toString(), duration: Number.isFinite(duration) ? duration : 0, discontinuity });
      duration = null;
      discontinuity = false;
    }
  }

  // The broadcast is wherever most segments live; anything else is an ad.
  // (Counted, not timed: an ad break of long segments must not outweigh a
  // short VOD of two-second ones.)
  const byLocation = new Map<string, number>();
  for (const s of raw) byLocation.set(locationOf(s.url), (byLocation.get(locationOf(s.url)) ?? 0) + 1);
  const main = [...byLocation.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  let t = 0;
  let dropped = 0;
  const segments: HlsSegment[] = [];
  for (const s of raw) {
    if (main !== undefined && locationOf(s.url) !== main) {
      dropped += s.duration;
      continue;
    }
    segments.push({ url: s.url, duration: s.duration, start: Math.round(t * 1000) / 1000, discontinuity: s.discontinuity });
    t += s.duration;
  }
  return { header, segments, durationSec: Math.round(t * 1000) / 1000, droppedSec: Math.round(dropped * 1000) / 1000 };
}

/**
 * The rendition to download: the tallest at or under `maxHeight` — or, for
 * the scan copy, the cheapest one that still has a picture.
 */
export function pickVariant(variants: HlsVariant[], want: { maxHeight?: number | null; smallest?: boolean }): HlsVariant | null {
  if (!variants.length) return null;
  const withVideo = variants.filter((v) => v.height !== null && v.height > 0);
  const pool = withVideo.length ? withVideo : variants;
  if (want.smallest) {
    return [...pool].sort((a, b) => (a.height ?? 0) - (b.height ?? 0) || (a.bandwidth ?? 0) - (b.bandwidth ?? 0))[0];
  }
  const cap = want.maxHeight ?? Infinity;
  const fitting = pool.filter((v) => (v.height ?? 0) <= cap);
  const sorted = (fitting.length ? fitting : pool).sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.bandwidth ?? 0) - (a.bandwidth ?? 0));
  return fitting.length ? sorted[0] : sorted[sorted.length - 1];
}

/**
 * A playlist of only the segments covering [from, to), and where in the
 * broadcast it really starts and ends: whole segments, so the copy needs no
 * re-encode and never opens on a broken frame.
 */
export function rangePlaylist(media: HlsMedia, from: number, to: number): { text: string; start: number; end: number; segments: number } {
  const picked = media.segments.filter((s) => s.start + s.duration > from && s.start < to);
  if (!picked.length) throw new Error(`No segments cover ${from}s–${to}s of a ${media.durationSec}s VOD.`);
  const target = Math.ceil(Math.max(...picked.map((s) => s.duration)));
  const body = picked.flatMap((s, i) => [...(s.discontinuity && i > 0 ? ['#EXT-X-DISCONTINUITY'] : []), `#EXTINF:${s.duration.toFixed(3)},`, s.url]);
  const text = ['#EXTM3U', '#EXT-X-VERSION:6', `#EXT-X-TARGETDURATION:${target}`, '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MEDIA-SEQUENCE:0', ...media.header, ...body, '#EXT-X-ENDLIST', ''].join('\n');
  const last = picked[picked.length - 1];
  return { text, start: picked[0].start, end: Math.round((last.start + last.duration) * 1000) / 1000, segments: picked.length };
}

/** Fetches a playlist; the caller decides how (plain, or with impersonation). */
export type PlaylistFetcher = (url: string, signal?: AbortSignal) => Promise<string>;

export const plainPlaylistFetcher: PlaylistFetcher = async (url, signal) => {
  const res = await fetch(url, {
    signal,
    headers: {
      Accept: 'application/vnd.apple.mpegurl, */*',
      Referer: 'https://kick.com/',
      Origin: 'https://kick.com',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
    },
  });
  if (!res.ok) throw new Error(`The VOD playlist answered ${res.status}.`);
  return res.text();
};

/** The master playlist's renditions, or a single one when the URL is already a media playlist. */
export async function loadVariants(url: string, fetcher: PlaylistFetcher = plainPlaylistFetcher, signal?: AbortSignal): Promise<HlsVariant[]> {
  const text = await fetcher(url, signal);
  if (isMasterPlaylist(text)) return parseMaster(text, url);
  return [{ url, bandwidth: null, height: null, name: null }];
}

export async function loadMedia(url: string, fetcher: PlaylistFetcher = plainPlaylistFetcher, signal?: AbortSignal): Promise<HlsMedia> {
  const media = parseMedia(await fetcher(url, signal), url);
  if (!media.segments.length) throw new Error('The VOD playlist has no segments.');
  return media;
}

/**
 * Download the segments covering [from, to) into an MP4, stream copy, and
 * say which part of the broadcast that really is. The local playlist names
 * remote segments, hence the protocol whitelist.
 */
export async function downloadRange(
  media: HlsMedia,
  from: number,
  to: number,
  outPath: string,
  options: RunOptions = {},
): Promise<{ start: number; end: number }> {
  const range = rangePlaylist(media, from, to);
  const list = `${outPath}.m3u8`;
  await writeFile(list, range.text);
  await runCommand(
    env.FFMPEG_PATH,
    [
      '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
      '-protocol_whitelist', 'file,http,https,tcp,tls,crypto',
      '-allowed_extensions', 'ALL',
      '-i', list,
      '-map', '0:v:0?', '-map', '0:a:0?',
      '-c', 'copy',
      '-bsf:a', 'aac_adtstoasc',
      '-movflags', '+faststart',
      outPath,
    ],
    { timeoutMs: 60 * 60 * 1000, ...options },
  );
  return { start: range.start, end: range.end };
}

export function sectionFileName(dir: string, i: number): string {
  return path.join(dir, `section-${String(i).padStart(3, '0')}.mp4`);
}
