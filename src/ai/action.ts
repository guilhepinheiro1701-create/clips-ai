/**
 * Action-based candidate generation.
 *
 * Until now every clip candidate grew outwards from a transcript segment, which
 * quietly meant: no speech, no clips. A gameplay recording where the player
 * says nothing for two minutes and then wins a fight produced nothing at all,
 * and the fight never even entered the ranking.
 *
 * This module finds those moments in the loudness envelope instead. The hard
 * part is not finding loud spots — it is that plenty of video is loud all the
 * way through. A match with a music bed sits near the peak for ten minutes
 * straight, so absolute level says nothing. What marks a moment is a *rise
 * above its own surroundings*, which is what `prominence` below measures.
 */
import { energyAt, smoothEnvelope, type EnergyEnvelope } from '@/video/audio-energy';
import type { CandidateWindow } from './segmentation';
import type { Scene, TranscriptSegmentData } from '@/types';
import { clamp, round } from '@/lib/utils';

export interface ActionPeak {
  /** Time of the burst's summit, in seconds from the start of the video. */
  time: number;
  /** How far the summit rose above its local surroundings, 0-1. */
  prominence: number;
  /** How abruptly it climbed. A hit is sharp; a crowd swelling is not. */
  rise: number;
  /** prominence and rise combined — what peaks are ranked and cut by. */
  strength: number;
}

export interface ActionDetectionOptions {
  /**
   * Width of the surroundings a peak is judged against. Too short and a peak
   * becomes its own baseline; too long and slow-building sections read as one
   * enormous peak.
   */
  baselineWindowSec?: number;
  /** Minimum rise above baseline to count at all. */
  minProminence?: number;
  /** Two peaks closer than this are the same moment; the stronger one wins. */
  minGapSec?: number;
  /** Hard cap, applied strongest-first. */
  maxPeaks?: number;
}

const DEFAULTS = {
  baselineWindowSec: 8,
  minProminence: 0.16,
  minGapSec: 2.5,
  maxPeaks: 120,
} satisfies Required<ActionDetectionOptions>;

/**
 * The percentile used for the local baseline.
 *
 * A mean would be dragged up by the very peak being measured, and a median
 * still is when half the window is loud. The 30th percentile answers the
 * question we actually care about: what is the quiet level around here?
 */
const BASELINE_PERCENTILE = 0.3;

/** Baselines are computed every this many seconds and interpolated between. */
const BASELINE_STRIDE_SEC = 0.5;

function percentile(sorted: Float64Array, count: number, p: number): number {
  if (count <= 0) return 0;
  const idx = clamp(Math.round(p * (count - 1)), 0, count - 1);
  return sorted[idx];
}

/**
 * Local baseline curve, sampled on a coarse grid.
 *
 * Sorting a fresh window at every one of an hour's 72,000 slots would be
 * needlessly slow, and the baseline does not move fast enough to need it.
 */
function baselineCurve(values: Float32Array, hz: number, windowSec: number): Float32Array {
  const out = new Float32Array(values.length);
  if (!values.length) return out;

  const radius = Math.max(1, Math.round((windowSec * hz) / 2));
  const stride = Math.max(1, Math.round(BASELINE_STRIDE_SEC * hz));
  const scratch = new Float64Array(radius * 2 + 1);

  const anchors: number[] = [];
  const levels: number[] = [];

  for (let i = 0; i < values.length; i += stride) {
    const from = Math.max(0, i - radius);
    const to = Math.min(values.length - 1, i + radius);
    let n = 0;
    for (let j = from; j <= to; j++) scratch[n++] = values[j];
    const slice = scratch.subarray(0, n);
    slice.sort();
    anchors.push(i);
    levels.push(percentile(slice, n, BASELINE_PERCENTILE));
  }

  // Linear interpolation between anchors.
  for (let a = 0; a < anchors.length; a++) {
    const start = anchors[a];
    const end = a + 1 < anchors.length ? anchors[a + 1] : values.length;
    const from = levels[a];
    const to = a + 1 < anchors.length ? levels[a + 1] : levels[a];
    const span = Math.max(1, end - start);
    for (let i = start; i < end && i < values.length; i++) {
      out[i] = from + ((to - from) * (i - start)) / span;
    }
  }
  return out;
}

/**
 * Find the moments where the audio rises out of its own background.
 */
export function findActionPeaks(
  envelope: EnergyEnvelope,
  options: ActionDetectionOptions = {},
): ActionPeak[] {
  const opts = { ...DEFAULTS, ...options };
  if (!envelope.values.length) return [];

  // A single loud slot is a click, not a moment. 0.3s keeps transients while
  // dropping one-frame spikes.
  const smooth = smoothEnvelope(envelope, 0.3);
  const values = smooth.values;
  const hz = smooth.hz;
  const baseline = baselineCurve(values, hz, opts.baselineWindowSec);

  const prominence = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    prominence[i] = Math.max(0, values[i] - baseline[i]);
  }

  // Local maxima of prominence, above the floor.
  const found: ActionPeak[] = [];
  const riseSlots = Math.max(1, Math.round(0.6 * hz));

  for (let i = 1; i < prominence.length - 1; i++) {
    const p = prominence[i];
    if (p < opts.minProminence) continue;
    if (p < prominence[i - 1] || p < prominence[i + 1]) continue;

    // How much of this rise happened in the last 0.6s. A sudden hit climbs
    // almost all of it; a slow swell almost none.
    const before = prominence[Math.max(0, i - riseSlots)];
    const rise = clamp((p - before) / Math.max(0.05, p), 0, 1);

    found.push({
      time: round(smooth.startSec + i / hz, 3),
      prominence: round(p, 4),
      rise: round(rise, 4),
      // Prominence is the substance; rise is the confidence that it is a hit
      // rather than a gradual change in the mix.
      strength: round(clamp(p * (0.7 + 0.3 * rise), 0, 1), 4),
    });
  }

  // Thin out neighbours, strongest first, so a five-second firefight yields one
  // peak rather than forty.
  found.sort((a, b) => b.strength - a.strength);
  const kept: ActionPeak[] = [];
  for (const peak of found) {
    if (kept.length >= opts.maxPeaks) break;
    if (kept.some((k) => Math.abs(k.time - peak.time) < opts.minGapSec)) continue;
    kept.push(peak);
  }

  kept.sort((a, b) => a.time - b.time);
  return kept;
}

export interface ActionWindowOptions {
  minDurationSec: number;
  maxDurationSec: number;
  videoDurationSec: number;
  scenes?: Scene[];
  /**
   * Where the peak sits inside the clip, as a fraction of its length. The
   * build-up goes before it and the reaction after, so this is above 0.5.
   */
  peakPosition?: number;
}

/**
 * The share of the [min, max] range an action clip aims for.
 *
 * An action moment is over quickly. Padding it to the maximum to satisfy a
 * duration preset is how you get a 60-second clip with four good seconds in it.
 */
const ACTION_TARGET_FRACTION = 0.3;

/** Default: the payoff lands around two-thirds in, leaving room to react. */
const DEFAULT_PEAK_POSITION = 0.62;

/**
 * Turn peaks into candidate windows, carrying over whatever was said inside
 * them so a peak with speech is still judged on that speech too.
 */
export function buildActionCandidates(
  peaks: ActionPeak[],
  segments: TranscriptSegmentData[],
  options: ActionWindowOptions,
): CandidateWindow[] {
  if (!peaks.length) return [];

  const minDur = Math.max(3, options.minDurationSec);
  const maxDur = Math.max(minDur + 1, options.maxDurationSec);
  const target = clamp(minDur + (maxDur - minDur) * ACTION_TARGET_FRACTION, minDur, maxDur);
  const position = clamp(options.peakPosition ?? DEFAULT_PEAK_POSITION, 0.2, 0.9);
  const video = options.videoDurationSec;

  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const out: CandidateWindow[] = [];

  for (const peak of peaks) {
    let start = peak.time - target * position;
    let end = start + target;

    // Slide, rather than shrink, at the edges of the video: a peak four
    // seconds in still deserves a full-length clip.
    if (start < 0) {
      start = 0;
      end = Math.min(video, target);
    }
    if (end > video) {
      end = video;
      start = Math.max(0, end - target);
    }
    if (end - start < minDur) continue;

    const covered = sorted.filter((s) => s.end > start && s.start < end);
    const speakers = new Set(covered.map((s) => s.speaker).filter(Boolean) as string[]);

    out.push({
      start: round(start, 3),
      end: round(end, 3),
      segmentIndices: covered.map((s) => s.index),
      text: covered.map((s) => s.text.trim()).join(' ').replace(/\s+/g, ' ').trim(),
      sceneAlignmentSec: nearestScene(start, end, options.scenes),
      speakerCount: speakers.size || 1,
      source: 'action',
      actionStrength: peak.strength,
      actionTime: peak.time,
    });
  }

  return out;
}

function nearestScene(start: number, end: number, scenes: Scene[] | undefined): number {
  if (!scenes || !scenes.length) return Infinity;
  let best = Infinity;
  for (const s of scenes) {
    best = Math.min(best, Math.abs(s.start - start), Math.abs(s.end - start), Math.abs(s.start - end), Math.abs(s.end - end));
  }
  return best;
}

/** Overlap of two windows as a fraction of the shorter one. */
function overlapFraction(a: CandidateWindow, b: CandidateWindow): number {
  const inter = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  if (inter <= 0) return 0;
  const shorter = Math.min(a.end - a.start, b.end - b.start);
  return shorter > 0 ? inter / shorter : 0;
}

export interface MergeOptions {
  /**
   * 0 keeps only speech windows, 1 lets action windows make up most of the
   * set. This is the "more speech ↔ more action" control.
   */
  balance: number;
  /** Total windows the scorer should receive. */
  maxCandidates?: number;
  /** Above this overlap with a speech window, an action window adds nothing. */
  redundantOverlap?: number;
}

/**
 * Combine the two candidate sets.
 *
 * Where an action window lands on top of a speech window they are the same
 * moment, and the speech one is strictly better informed — it has text to
 * score. So the action window only survives where the transcript was not
 * already looking, which is exactly the gap this whole module exists to fill.
 */
export function mergeCandidates(
  speech: CandidateWindow[],
  action: CandidateWindow[],
  options: MergeOptions,
): CandidateWindow[] {
  const balance = clamp(options.balance, 0, 1);
  const maxCandidates = options.maxCandidates ?? 240;
  const redundant = options.redundantOverlap ?? 0.6;

  if (balance <= 0 || !action.length) return speech.slice(0, maxCandidates);

  const novel = action
    .filter((a) => !speech.some((s) => overlapFraction(a, s) >= redundant))
    .sort((a, b) => (b.actionStrength ?? 0) - (a.actionStrength ?? 0));

  // With no speech at all the balance is irrelevant — action is all there is,
  // and refusing to fill the set would mean returning nothing.
  if (!speech.length) return novel.slice(0, maxCandidates);

  const actionBudget = Math.min(novel.length, Math.round(maxCandidates * balance));
  const speechBudget = Math.max(0, maxCandidates - actionBudget);

  const merged = [...speech.slice(0, speechBudget), ...novel.slice(0, actionBudget)];
  merged.sort((a, b) => a.start - b.start);
  return merged;
}

/**
 * Mean action strength over a window, used as a score factor.
 *
 * Read off the envelope rather than the peak list so a window that merely
 * contains sustained intensity — a whole chaotic teamfight — scores for it too,
 * not just one that happens to hold a summit.
 */
export function windowActionStrength(
  envelope: EnergyEnvelope | undefined,
  start: number,
  end: number,
): number | undefined {
  if (!envelope || !envelope.values.length || end <= start) return undefined;
  const step = 1 / envelope.hz;
  let sum = 0;
  let n = 0;
  for (let t = start; t < end; t += step) {
    sum += energyAt(envelope, t);
    n++;
  }
  return n ? round(clamp(sum / n, 0, 1), 4) : undefined;
}
