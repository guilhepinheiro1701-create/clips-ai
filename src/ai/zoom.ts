/**
 * Automatic zoom.
 *
 * Short-form editors punch in when something lands — a raised voice, a kill,
 * the line the whole clip exists for — and pull back out. Doing it by hand is
 * most of the work in editing a clip; doing it on a timer looks mechanical.
 * This picks the moments from the audio energy the clip already carries.
 *
 * Three rules keep it from feeling seasick, and each one exists because
 * breaking it looks bad:
 *
 *   - a punch has to be *earned*: louder than this clip's own typical level,
 *     not merely loud;
 *   - two punches cannot sit on top of each other, so there is a minimum gap;
 *   - and the whole clip has a budget, because a clip that is zoomed most of
 *     the time reads as one long shake rather than as emphasis.
 */
import { energyAt, smoothEnvelope, type EnergyEnvelope } from '@/video/audio-energy';
import { round } from '@/lib/utils';
import type { TranscriptWord } from '@/types';

export interface ZoomKeyframe {
  /** Seconds from the start of the clip. */
  t: number;
  /** 1 is the full frame; 1.3 shows 77% of it. */
  z: number;
}

export interface ZoomPlan {
  keyframes: ZoomKeyframe[];
  /**
   * When each punch begins, in seconds from the clip start.
   *
   * Derivable from the keyframes, but only by knowing that each punch emits
   * two at z=1 — which is exactly the kind of thing a caller should not have
   * to reverse-engineer. The editor shows these as markers.
   */
  punches: number[];
  /** How much of the clip is spent zoomed in, 0-1. Reported, not enforced. */
  coverage: number;
}

export interface ZoomStyle {
  /** Tightest punch. 1 disables auto-zoom entirely. */
  maxZoom: number;
  /** How far above the clip's own median a moment must be to count, 0-1. */
  threshold: number;
  /** Seconds a punch holds at full zoom. */
  holdSec: number;
  /** Seconds to ease in, and again to ease out. */
  rampSec: number;
  /** Minimum seconds between the start of one punch and the next. */
  minGapSec: number;
  /** Most of the clip that may be zoomed, 0-1. */
  maxCoverage: number;
  /**
   * The longest the picture may stay still, in seconds, while someone talks.
   * Loudness alone leaves a calm talking head without a single punch for a
   * whole minute, and a still frame is where viewers swipe away. Longer
   * stretches get a punch on a sentence end (the beat short-form editors cut
   * on). 0 or unset: loudness only.
   */
  maxQuietSec?: number;
}

/** Seconds the level must stay above the trigger for a punch to count. */
export const SUSTAIN_SEC = 0.5;

export const NO_ZOOM: ZoomStyle = {
  maxZoom: 1,
  threshold: 1,
  holdSec: 0,
  rampSec: 0,
  minGapSec: 0,
  maxCoverage: 0,
  maxQuietSec: 0,
};

/** A beat punch never comes closer than this to another punch. */
export const BEAT_MIN_GAP_SEC = 3;
const SENTENCE_END = /[.!?…]["')»]*$/;

export interface PlanAutoZoomOptions {
  /** Clip bounds in source time. */
  start: number;
  end: number;
  envelope: EnergyEnvelope;
  style: ZoomStyle;
  /** Scene cut times in source seconds. A punch never spans one. */
  sceneCuts?: number[];
  /** The clip's words (source seconds), for the sentence-end beats of `style.maxQuietSec`. */
  words?: TranscriptWord[];
}

export function planAutoZoom(options: PlanAutoZoomOptions): ZoomPlan {
  const { start, end, style, sceneCuts = [] } = options;
  const duration = end - start;

  if (style.maxZoom <= 1.001 || duration <= 0) {
    return { keyframes: [], punches: [], coverage: 0 };
  }

  const punchSpan = style.rampSec * 2 + style.holdSec;
  const loud = loudPunches(options, punchSpan);
  const punches = [...loud, ...beatPunches(options, loud, punchSpan)].sort((a, b) => a - b);

  if (!punches.length) return { keyframes: [], punches: [], coverage: 0 };

  const keyframes: ZoomKeyframe[] = [{ t: 0, z: 1 }];
  for (const at of punches) {
    keyframes.push({ t: round(at, 3), z: 1 });
    keyframes.push({ t: round(at + style.rampSec, 3), z: style.maxZoom });
    keyframes.push({ t: round(at + style.rampSec + style.holdSec, 3), z: style.maxZoom });
    keyframes.push({ t: round(at + punchSpan, 3), z: 1 });
  }
  keyframes.push({ t: round(duration, 3), z: 1 });

  // Times must be strictly increasing for the renderer's interpolation.
  const deduped: ZoomKeyframe[] = [];
  for (const kf of keyframes) {
    const previous = deduped[deduped.length - 1];
    if (previous && kf.t <= previous.t) {
      previous.z = Math.max(previous.z, kf.z);
      continue;
    }
    deduped.push(kf);
  }

  return {
    keyframes: deduped,
    punches: punches.map((at) => round(at, 3)),
    coverage: round((punches.length * punchSpan) / duration, 3),
  };
}

/** Punches the voice earns: louder than this clip's own typical level, held for a moment. Clip seconds. */
function loudPunches(options: PlanAutoZoomOptions, punchSpan: number): number[] {
  const { start, end, style, sceneCuts = [] } = options;
  const duration = end - start;
  const envelope = smoothEnvelope(options.envelope, 0.4);

  // A punch is judged against this clip, not against an absolute level: a
  // quietly recorded podcast should still get emphasis on its loudest lines.
  const samples: number[] = [];
  for (let t = 0; t < duration; t += 1 / envelope.hz) {
    samples.push(energyAt(envelope, start + t));
  }
  if (samples.length < 4) return [];

  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const p90 = sorted[Math.floor(sorted.length * 0.9)];
  const peak = sorted[sorted.length - 1];

  // The loud reference is the 90th percentile — robust when loudness is spread
  // through the clip, as it is in speech. But one short event, the typical
  // gameplay highlight, fills less than a tenth of the clip, and there the 90th
  // percentile is still the quiet bed: the clip read as flat and the one moment
  // worth a punch got none. When the 90th percentile sees nothing, the
  // (already smoothed) peak is what says whether anything happened.
  const loud = p90 - median >= 0.05 ? p90 : peak;
  // A clip with no dynamics at all has nothing to emphasise.
  if (loud - median < 0.05) return [];

  const trigger = median + (loud - median) * style.threshold;
  const budgetSec = duration * style.maxCoverage;

  const punches: number[] = [];
  let spent = 0;
  let lastStart = -Infinity;

  // A punch needs the voice to stay up for half a second. A laugh, a cough
  // or a hand on the table spikes the level for a moment and earned punches
  // that landed on nothing.
  const sustain = Math.max(1, Math.round(SUSTAIN_SEC * envelope.hz));
  const sustained = (i: number) => {
    for (let k = i; k < i + sustain; k++) if (k >= samples.length || samples[k] < trigger) return false;
    return true;
  };

  for (let i = 0; i < samples.length; i++) {
    if (samples[i] < trigger || !sustained(i)) continue;

    const at = i / envelope.hz;
    if (at - lastStart < style.minGapSec) continue;
    // Leave room to ease back out before the clip ends, or the last frame is
    // left sitting at full zoom.
    if (at + punchSpan > duration) break;
    if (spent + punchSpan > budgetSec) break;
    // Never hold a zoom across a cut: the shot changes underneath it and the
    // punch reads as a mistake. Gameplay cuts constantly, so this matters most
    // exactly where zoom is most useful.
    if (crossesCut(start + at, start + at + punchSpan, sceneCuts)) continue;

    punches.push(at);
    lastStart = at;
    spent += punchSpan;
  }
  return punches;
}

/**
 * Punches on the beat of the speech, for stretches the voice alone left
 * still: where more than `maxQuietSec` passes without a punch, one lands as
 * a sentence ends (failing that, on a comma or a breath), as near the middle
 * of the stretch as it can, until no stretch is that long. Clip seconds.
 */
export function beatPunches(options: PlanAutoZoomOptions, taken: number[], punchSpan: number): number[] {
  const { start, end, style, words = [], sceneCuts = [] } = options;
  const quiet = style.maxQuietSec ?? 0;
  const duration = end - start;
  if (!(quiet > 0) || !words.length) return [];

  // Where a sentence (2), a clause or a breath (1) ends, in clip seconds.
  const inClip = words.filter((w) => w.s >= start - 0.05 && w.e <= end + 0.05);
  const candidates: Array<{ at: number; strength: number }> = [];
  inClip.forEach((w, i) => {
    const next = inClip[i + 1];
    if (!next) return;
    const pause = next.s - w.e;
    const strength = SENTENCE_END.test(w.w) ? 2 : (w.w.endsWith(',') && pause >= 0.2) || pause >= 0.35 ? 1 : 0;
    if (strength) candidates.push({ at: w.e - start, strength });
  });

  const fits = (at: number, all: number[]) =>
    at >= BEAT_MIN_GAP_SEC - 1 &&
    at + punchSpan <= duration - 0.3 &&
    !crossesCut(start + at, start + at + punchSpan, sceneCuts) &&
    all.every((p) => Math.abs(p - at) >= Math.max(BEAT_MIN_GAP_SEC, punchSpan + 0.5));

  const beats: number[] = [];
  for (let guard = 0; guard < 200; guard++) {
    const marks = [0, ...taken, ...beats, duration].sort((a, b) => a - b);
    let added = false;
    for (let k = 0; k + 1 < marks.length; k++) {
      const [a, b] = [marks[k], marks[k + 1]];
      if (b - a <= quiet) continue;
      const middle = (a + b) / 2;
      const all = [...taken, ...beats];
      const open = candidates.filter((c) => c.at > a && c.at < b && fits(c.at, all));
      if (!open.length) continue;
      const best = Math.max(...open.map((c) => c.strength));
      const pick = open.filter((c) => c.strength === best).sort((x, y) => Math.abs(x.at - middle) - Math.abs(y.at - middle))[0];
      beats.push(pick.at);
      added = true;
      break;
    }
    if (!added) break;
  }
  return beats.sort((a, b) => a - b);
}

function crossesCut(from: number, to: number, cuts: number[]): boolean {
  return cuts.some((cut) => cut > from && cut < to);
}

// The curve itself lives where the browser can import it (the editor preview
// draws the same zoom the render does).
export { rebaseZoomPlan, zoomAt } from '@/lib/zoom-curve';
