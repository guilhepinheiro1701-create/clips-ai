/**
 * The parts of a VOD that are actually downloaded, and the one file they
 * become.
 *
 * Only the stretches around the moments are fetched at full quality — with
 * room either side so the transcript can find a clean start and the user can
 * stretch a clip in the editor. They are then joined, in broadcast order,
 * into a single source file. That keeps every downstream step (transcription,
 * reframing, the editor, rendering) working on one ordinary video, while the
 * section map remembers where each piece came from in the broadcast.
 *
 * A clip never crosses from one section into the next: the seam is a jump in
 * time. The analysis keeps clips inside their section, and so does the editor.
 */
import { readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { probeMedia, runFfmpeg } from '@/video/ffmpeg';
import { runYtDlp } from '@/video/ytdlp';
import type { VodMoment, VodSection } from './types';

export interface PlannedSection {
  /** VOD seconds. */
  vodStart: number;
  vodEnd: number;
  momentIds: string[];
}

/**
 * Padded ranges around the moments, merged where they touch: two moments a
 * minute apart become one download, not two overlapping ones.
 */
export function planSections(
  moments: Array<Pick<VodMoment, 'id' | 'start' | 'end'>>,
  durationSec: number,
  pad: { before: number; after: number },
): PlannedSection[] {
  const ranges = moments
    .map((m) => ({
      vodStart: Math.max(0, Math.floor(m.start - pad.before)),
      vodEnd: Math.min(durationSec, Math.ceil(m.end + pad.after)),
      momentIds: [m.id],
    }))
    .sort((a, b) => a.vodStart - b.vodStart);

  const merged: PlannedSection[] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.vodStart <= last.vodEnd + 5) {
      last.vodEnd = Math.max(last.vodEnd, r.vodEnd);
      last.momentIds.push(...r.momentIds);
    } else {
      merged.push({ ...r, momentIds: [...r.momentIds] });
    }
  }
  return merged;
}

export interface FormatChoice {
  selector: string;
  height: number | null;
  /** Estimated bytes for the planned sections. */
  estimatedBytes: number | null;
}

/**
 * The best quality (up to 1080p) whose estimated size fits the budget.
 *
 * Bitrates come from the VOD's own format list, so a 1080p60 stream at
 * 8 Mbps and a 1080p30 one at 4 Mbps are judged on what they really cost.
 */
export function chooseQuality(
  formats: Array<{ height?: number | null; tbr?: number | null; vcodec?: string | null }>,
  totalSec: number,
  budgetBytes: number,
): FormatChoice {
  const heights = [...new Set(
    formats
      .filter((f) => f.vcodec !== 'none' && typeof f.height === 'number' && f.height > 0 && f.height <= 1080)
      .map((f) => f.height as number),
  )].sort((a, b) => b - a);

  for (const h of heights) {
    const tbr = Math.max(0, ...formats.filter((f) => f.height === h).map((f) => f.tbr ?? 0));
    const estimate = tbr > 0 ? (tbr * 1000 * totalSec) / 8 : null;
    if (estimate === null || estimate <= budgetBytes * 0.92) {
      return { selector: selectorFor(h), height: h, estimatedBytes: estimate };
    }
  }
  const lowest = heights[heights.length - 1] ?? null;
  return { selector: lowest ? selectorFor(lowest) : 'b/bv*+ba', height: lowest, estimatedBytes: null };
}

function selectorFor(height: number): string {
  // Stream VODs are muxed HLS renditions ("1080p60"): one format with both
  // tracks. The fallbacks cover a split-track source just in case.
  return `b[height<=${height}]/bv*[height<=${height}]+ba/b`;
}

/**
 * Fetch the planned sections, one file each, into `dir`.
 *
 * yt-dlp cuts HLS at the segment level, so only the needed two-second
 * fragments are downloaded — an hour into an eight-hour VOD costs the same as
 * the first minute.
 */
export async function downloadSections(
  url: string,
  sections: PlannedSection[],
  dir: string,
  options: { selector: string; signal?: AbortSignal; onProgress?: (fraction: number) => void },
): Promise<string[]> {
  const files: string[] = [];
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    const out = path.join(dir, `section-${String(i).padStart(3, '0')}.%(ext)s`);
    await runYtDlp(
      url,
      [
        '-f', options.selector,
        '--download-sections', `*${s.vodStart}-${s.vodEnd}`,
        '--merge-output-format', 'mp4',
        '--remux-video', 'mp4',
        '-o', out,
      ],
      {
        signal: options.signal,
        timeoutMs: 60 * 60 * 1000,
        onStdout: (chunk) => {
          for (const match of chunk.matchAll(/\[download\]\s+([\d.]+)%/g)) {
            const pct = Number(match[1]);
            if (Number.isFinite(pct)) options.onProgress?.((i + Math.min(1, pct / 100)) / sections.length);
          }
        },
      },
    );
    const prefix = `section-${String(i).padStart(3, '0')}.`;
    const produced = (await readdir(dir)).filter((f) => f.startsWith(prefix) && f.endsWith('.mp4'));
    if (!produced.length) throw new Error(`Section ${i + 1} (${s.vodStart}s–${s.vodEnd}s) did not download.`);
    files.push(path.join(dir, produced[0]));
    options.onProgress?.((i + 1) / sections.length);
  }
  return files;
}

/**
 * Join the section files into one source, and record where each one landed.
 *
 * Stream copy, no re-encode: every section is the same rendition of the same
 * broadcast, so the codecs match and joining is a remux that takes seconds.
 * Each section's place in the joined file is taken from its *measured*
 * length, not the requested one — HLS cuts land on segment boundaries.
 */
export async function stitchSections(
  files: string[],
  planned: PlannedSection[],
  outPath: string,
  options: { signal?: AbortSignal } = {},
): Promise<VodSection[]> {
  const sections: VodSection[] = [];
  let cursor = 0;
  for (let i = 0; i < files.length; i++) {
    const probe = await probeMedia(files[i], { signal: options.signal });
    const length = probe.durationSec || planned[i].vodEnd - planned[i].vodStart;
    sections.push({
      start: round(cursor),
      end: round(cursor + length),
      vodStart: planned[i].vodStart,
      momentIds: planned[i].momentIds,
    });
    cursor += length;
  }

  if (files.length === 1) {
    await runFfmpeg(['-i', files[0], '-c', 'copy', '-movflags', '+faststart', outPath], { signal: options.signal });
  } else {
    const list = path.join(path.dirname(outPath), 'sections.txt');
    // The concat demuxer's own quoting: single quotes, with ' escaped.
    await writeFile(list, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
    await runFfmpeg(
      [
        '-f', 'concat', '-safe', '0', '-i', list,
        '-c', 'copy',
        '-fflags', '+genpts',
        '-avoid_negative_ts', 'make_zero',
        '-movflags', '+faststart',
        outPath,
      ],
      { signal: options.signal },
    );
    await rm(list, { force: true });
  }
  const size = (await stat(outPath)).size;
  if (!size) throw new Error('Joining the sections produced an empty file.');
  return sections;
}

// ---------------------------------------------------------------------------
// Two clocks
// ---------------------------------------------------------------------------

export function sectionAt(sections: VodSection[], t: number): VodSection | null {
  return sections.find((s) => t >= s.start - 0.001 && t <= s.end + 0.001) ?? null;
}

/** Stitched-file seconds → broadcast seconds. */
export function toVodTime(sections: VodSection[], t: number): number | null {
  const s = sectionAt(sections, t);
  return s ? round(s.vodStart + (t - s.start)) : null;
}

/** Broadcast seconds → stitched-file seconds, when that moment was downloaded. */
export function fromVodTime(sections: VodSection[], vodT: number): number | null {
  for (const s of sections) {
    const local = vodT - s.vodStart;
    if (local >= 0 && local <= s.end - s.start) return round(s.start + local);
  }
  return null;
}

/** Clamp a clip to the section it starts in, so it never spans a seam. */
export function clampToSection(sections: VodSection[], start: number, end: number): { start: number; end: number } {
  const s = sectionAt(sections, start) ?? sectionAt(sections, end);
  if (!s) return { start, end };
  return { start: Math.max(s.start, start), end: Math.min(s.end, end) };
}

const round = (v: number) => Math.round(v * 1000) / 1000;
