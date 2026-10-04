/**
 * Candidate window generation.
 *
 * Rather than slicing the video on a fixed grid, we grow windows outwards from
 * every transcript segment that could plausibly *open* a clip, then snap the
 * boundaries onto natural speech pauses and scene cuts. That is what stops
 * clips from beginning mid-word.
 */
import type { Scene, TranscriptSegmentData } from '@/types';
import { clamp, round } from '@/lib/utils';

export interface CandidateWindow {
  start: number;
  end: number;
  segmentIndices: number[];
  text: string;
  sceneAlignmentSec: number;
  speakerCount: number;
  /** Where this window came from. Speech windows grow from transcript segments. */
  source?: 'speech' | 'action' | 'ai';
  /** For action windows: the strength of the peak they were built around, 0-1. */
  actionStrength?: number;
  /** For action windows: the time of that peak, so cuts can avoid landing on it. */
  actionTime?: number;
}

export interface SegmentationOptions {
  minDurationSec: number;
  maxDurationSec: number;
  videoDurationSec: number;
  scenes?: Scene[];
  /** How far a boundary may move to land on a pause/cut. */
  snapToleranceSec?: number;
  /** Cap on how many windows we produce, to bound scoring cost. */
  maxCandidates?: number;
}

/** Distance from `t` to the nearest scene boundary, or Infinity if none. */
export function nearestSceneDistance(t: number, scenes: Scene[] | undefined): number {
  if (!scenes || !scenes.length) return Infinity;
  let best = Infinity;
  for (const s of scenes) {
    best = Math.min(best, Math.abs(s.start - t), Math.abs(s.end - t));
  }
  return best;
}

/**
 * Gaps in speech are the most reliable natural cut points we have.
 * Returns times sorted ascending.
 */
export function findSpeechPauses(segments: TranscriptSegmentData[], minGapSec = 0.28): number[] {
  const pauses: number[] = [];
  for (let i = 1; i < segments.length; i++) {
    const gap = segments[i].start - segments[i - 1].end;
    if (gap >= minGapSec) {
      pauses.push(round(segments[i - 1].end + gap / 2, 3));
    }
  }
  return pauses;
}

/** Median segment duration — used to size the start-position stride. */
function estimateSegmentLength(segments: TranscriptSegmentData[]): number {
  if (!segments.length) return 4;
  const durations = segments.map((s) => Math.max(0.2, s.end - s.start)).sort((a, b) => a - b);
  return durations[Math.floor(durations.length / 2)];
}

export function buildCandidates(
  segments: TranscriptSegmentData[],
  options: SegmentationOptions,
): CandidateWindow[] {
  if (!segments.length) return [];

  const {
    minDurationSec,
    maxDurationSec,
    videoDurationSec,
    scenes,
    maxCandidates = 240,
  } = options;

  const minDur = Math.max(3, minDurationSec);
  const maxDur = Math.max(minDur + 1, maxDurationSec);
  const sorted = [...segments].sort((a, b) => a.start - b.start);

  const windows: CandidateWindow[] = [];
  const seen = new Set<string>();

  // Every segment is a potential clip opening, but a long transcript would
  // produce tens of thousands of windows. Striding over *start* positions keeps
  // the candidate set bounded while still sampling the entire timeline —
  // truncating instead would silently ignore the back half of the video.
  const avgWindowsPerStart = Math.max(1, Math.round(maxDur / Math.max(1, estimateSegmentLength(sorted))));
  const stride = Math.max(1, Math.ceil((sorted.length * avgWindowsPerStart) / (maxCandidates * 3)));

  for (let i = 0; i < sorted.length; i += stride) {
    const startSeg = sorted[i];
    if (startSeg.start >= videoDurationSec) break;

    // Grow the window segment by segment until it is long enough, then keep
    // emitting a window at every subsequent segment boundary until we exceed
    // the max. Every emitted window therefore ends on a real sentence end.
    let end = startSeg.end;
    const indices: number[] = [];
    const texts: string[] = [];
    const speakers = new Set<string>();

    for (let j = i; j < sorted.length; j++) {
      const seg = sorted[j];
      end = seg.end;
      indices.push(seg.index);
      texts.push(seg.text.trim());
      if (seg.speaker) speakers.add(seg.speaker);

      const duration = end - startSeg.start;
      if (duration < minDur) continue;
      if (duration > maxDur) break;

      const key = `${round(startSeg.start, 2)}:${round(end, 2)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      windows.push({
        start: round(startSeg.start, 3),
        end: round(Math.min(end, videoDurationSec), 3),
        segmentIndices: [...indices],
        text: texts.join(' ').replace(/\s+/g, ' ').trim(),
        sceneAlignmentSec: Math.min(
          nearestSceneDistance(startSeg.start, scenes),
          nearestSceneDistance(end, scenes),
        ),
        speakerCount: speakers.size || 1,
        source: 'speech',
      });
    }
  }

  if (windows.length <= maxCandidates) return windows;

  // Too many windows: keep an even spread across the timeline rather than
  // truncating (which would drop the whole back half of the video).
  const trimStride = windows.length / maxCandidates;
  const trimmed: CandidateWindow[] = [];
  for (let i = 0; i < maxCandidates; i++) {
    trimmed.push(windows[Math.floor(i * trimStride)]);
  }
  return trimmed;
}

/**
 * Nudge a candidate's boundaries onto the nearest speech pause or scene cut,
 * without letting the duration leave [min, max].
 */
export function snapBoundaries(
  window: CandidateWindow,
  pauses: number[],
  scenes: Scene[] | undefined,
  opts: { minDurationSec: number; maxDurationSec: number; toleranceSec?: number; videoDurationSec: number },
): CandidateWindow {
  const tol = opts.toleranceSec ?? 0.9;
  const anchors = [...pauses];
  if (scenes) for (const s of scenes) anchors.push(s.start, s.end);
  if (!anchors.length) return window;
  anchors.sort((a, b) => a - b);

  const nearest = (t: number): number => {
    let best = t;
    let bestD = tol;
    for (const a of anchors) {
      const d = Math.abs(a - t);
      if (d < bestD) {
        bestD = d;
        best = a;
      }
      if (a > t + tol) break;
    }
    return best;
  };

  let start = nearest(window.start);
  let end = nearest(window.end);

  start = clamp(start, 0, opts.videoDurationSec);
  end = clamp(end, 0, opts.videoDurationSec);

  const duration = end - start;
  if (duration < opts.minDurationSec || duration > opts.maxDurationSec || end <= start) {
    return window; // snapping would break the duration contract — leave it be.
  }
  return { ...window, start: round(start, 3), end: round(end, 3) };
}
