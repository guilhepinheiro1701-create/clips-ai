/**
 * Where a VOD's metadata and video come from.
 *
 * yt-dlp, normally: it knows Twitch and Kick and handles their quirks. When
 * yt-dlp cannot read a Kick VOD — its extractor still calls the endpoint Kick
 * retired in 2026 — the importer reads Kick's current API itself and pulls
 * the HLS playlist directly (`kick-vod.ts`, `hls.ts`). Which way worked is
 * recorded on the VOD (`info.backend`), so the scan, the sections and later
 * "extend" downloads all take the same road.
 */
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fetchRemoteMetadata } from '@/video/ytdlp';
import { downloadRange, loadMedia, loadVariants, pickVariant, plainPlaylistFetcher, type HlsMedia, type PlaylistFetcher } from './hls';
import { pythonGetter } from './chat/kick';
import { KickVodError, resolveKickVod } from './kick-vod';
import { vodInfoFromMetadata } from './probe';
import { concatFiles, downloadSections, type PlannedSection } from './sections';
import { downloadScanMedia } from './scan';
import type { VodRef } from './url';
import type { VodInfo, VodMode } from './types';

export type VodBackend = 'ytdlp' | 'kick-api';

interface FormatLike {
  height: number | null;
  tbr: number | null;
  vcodec: string | null;
}

/** Metadata through yt-dlp, or — for Kick, when yt-dlp fails — through Kick's own API. */
export async function probeVodSource(ref: VodRef, options: { signal?: AbortSignal } = {}): Promise<VodInfo> {
  try {
    const raw = await fetchRemoteMetadata(ref.url, options);
    return { ...vodInfoFromMetadata(ref, raw), backend: 'ytdlp' };
  } catch (err) {
    if (ref.platform !== 'kick' || options.signal?.aborted) throw err;
    try {
      const source = await resolveKickVod(ref, { signal: options.signal });
      const info = vodInfoFromMetadata(ref, source.meta);
      if (!info.durationSec) {
        // No entry in the channel list (or no length in it): the playlist knows.
        const media = await kickMedia(ref, { smallest: true }, options.signal);
        info.durationSec = Math.round(media.durationSec);
      }
      return { ...info, backend: 'kick-api' };
    } catch (kickErr) {
      if (options.signal?.aborted) throw kickErr;
      // Both ways failed: say what each one hit.
      const ytdlp = err instanceof Error ? err.message.replace(/^The download failed:\s*/, '') : String(err);
      throw new KickVodError(`${(kickErr as Error).message} (yt-dlp: ${ytdlp.slice(0, 160)})`, kickErr instanceof KickVodError ? kickErr.status : null, kickErr instanceof KickVodError && kickErr.blocked);
    }
  }
}

function refOf(info: VodInfo): VodRef {
  return { platform: info.platform, id: info.id, channel: info.channelSlug ?? info.channel, url: info.url, startAtSec: null };
}

/**
 * Playlists plainly first; when Kick turns that away (it can answer 403 to
 * clients that do not look like a browser), through yt-dlp's impersonating
 * networking — the same fallback the chat uses.
 */
const kickPlaylistFetcher: PlaylistFetcher = async (url, signal) => {
  try {
    return await plainPlaylistFetcher(url, signal);
  } catch (err) {
    if (signal?.aborted) throw err;
    const getter = pythonGetter(1);
    try {
      const res = await getter.get(url, signal, { headers: { Accept: '*/*', Referer: 'https://kick.com/', Origin: 'https://kick.com' } });
      if (res.status >= 200 && res.status < 300 && res.body.includes('#EXTM3U')) return res.body;
      throw err;
    } catch {
      throw err;
    } finally {
      getter.close?.();
    }
  }
};

/** A fresh media playlist: Kick's playback addresses are short-lived. */
async function kickMedia(ref: VodRef, want: { maxHeight?: number | null; smallest?: boolean }, signal?: AbortSignal): Promise<HlsMedia & { height: number | null }> {
  const { playlistUrl } = await resolveKickVod(ref, { signal, withMeta: false });
  const variant = pickVariant(await loadVariants(playlistUrl, kickPlaylistFetcher, signal), want);
  if (!variant) throw new KickVodError('The VOD playlist lists no renditions.');
  return { ...(await loadMedia(variant.url, kickPlaylistFetcher, signal)), height: variant.height };
}

/** The renditions on offer, for choosing a quality that fits the budget. */
export async function vodFormats(info: VodInfo, signal?: AbortSignal): Promise<FormatLike[]> {
  if (info.backend === 'kick-api') {
    const { playlistUrl } = await resolveKickVod(refOf(info), { signal, withMeta: false });
    return (await loadVariants(playlistUrl, kickPlaylistFetcher, signal)).map((v) => ({
      height: v.height,
      tbr: v.bandwidth ? v.bandwidth / 1000 : null,
      vcodec: 'avc1',
    }));
  }
  const meta = await fetchRemoteMetadata(info.url, { signal });
  const formats = Array.isArray(meta.formats) ? (meta.formats as Array<Record<string, unknown>>) : [];
  return formats.map((f) => ({
    height: typeof f.height === 'number' ? f.height : null,
    tbr: typeof f.tbr === 'number' ? f.tbr : null,
    vcodec: typeof f.vcodec === 'string' ? f.vcodec : null,
  }));
}

/** Pieces of the scan fetched at once: HLS is one segment at a time per connection. */
const SCAN_PARALLEL = 6;

export async function downloadVodScan(
  info: VodInfo,
  mode: VodMode,
  dir: string,
  options: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {},
): Promise<{ path: string; sizeBytes: number; hasVideo: boolean }> {
  if (info.backend !== 'kick-api') return downloadScanMedia(info.url, mode, dir, options);

  const media = await kickMedia(refOf(info), { smallest: true }, options.signal);
  const pieces = SCAN_PARALLEL;
  const step = media.durationSec / pieces;
  const files: string[] = new Array(pieces);
  let done = 0;
  const work = Array.from({ length: pieces }, (_, i) => i);
  await Promise.all(
    Array.from({ length: Math.min(pieces, 3) }, async () => {
      while (work.length) {
        const i = work.shift()!;
        const out = path.join(dir, `scan-part-${i}.mp4`);
        // Whole segments: each piece starts where the previous one's last segment ended.
        const from = i === 0 ? 0 : segmentStartAtOrAfter(media, i * step);
        const to = i === pieces - 1 ? media.durationSec : segmentStartAtOrAfter(media, (i + 1) * step);
        if (to > from) {
          await downloadRange(media, from, to - 0.001, out, { signal: options.signal });
          files[i] = out;
        }
        options.onProgress?.(++done / pieces);
      }
    }),
  );
  const scan = path.join(dir, 'scan.mp4');
  await concatFiles(files.filter(Boolean), scan, { signal: options.signal });
  return { path: scan, sizeBytes: (await stat(scan)).size, hasVideo: media.height !== null };
}

function segmentStartAtOrAfter(media: HlsMedia, t: number): number {
  return media.segments.find((s) => s.start >= t)?.start ?? media.durationSec;
}

/**
 * The planned sections, one file each. Through the Kick API the cuts land on
 * whole segments, so each section's real start is returned with it and the
 * caller records that — the chat and the video stay lined up to the second.
 */
export async function downloadVodSections(
  info: VodInfo,
  sections: PlannedSection[],
  dir: string,
  options: {
    selector: string;
    height?: number | null;
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
    /** Called as each section lands (see downloadSections). */
    onSection?: (index: number, file: string) => void;
  },
): Promise<{ files: string[]; planned: PlannedSection[] }> {
  if (info.backend !== 'kick-api') {
    return { files: await downloadSections(info.url, sections, dir, options), planned: sections };
  }
  const media = await kickMedia(refOf(info), { maxHeight: options.height ?? 1080 }, options.signal);
  const files: string[] = new Array(sections.length);
  const planned: PlannedSection[] = new Array(sections.length);
  const queue = sections.map((_, i) => i);
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, sections.length) }, async () => {
      while (queue.length) {
        const i = queue.shift()!;
        const s = sections[i];
        const out = path.join(dir, `section-${String(i).padStart(3, '0')}.mp4`);
        const real = await downloadRange(media, s.vodStart, s.vodEnd, out, { signal: options.signal });
        files[i] = out;
        planned[i] = { ...s, vodStart: real.start, vodEnd: real.end };
        options.onProgress?.(++done / sections.length);
        options.onSection?.(i, out);
      }
    }),
  );
  return { files, planned };
}
