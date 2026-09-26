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
}

export const NO_ZOOM: ZoomStyle = {
  maxZoom: 1,
  threshold: 1,
  holdSec: 0,
  rampSec: 0,
  minGapSec: 0,
  maxCoverage: 0,
};

export interface PlanAutoZoomOptions {
  /** Clip bounds in source time. */
  start: number;
  end: number;
  envelope: EnergyEnvelope;
  style: ZoomStyle;
  /** Scene cut times in source seconds. A punch never spans one. */
  sceneCuts?: number[];
}

export function planAutoZoom(options: PlanAutoZoomOptions): ZoomPlan {
  const { start, end, style, sceneCuts = [] } = options;
  const duration = end - start;

  if (style.maxZoom <= 1.001 || duration <= 0) {
    return { keyframes: [], punches: [], coverage: 0 };
  }

  const envelope = smoothEnvelope(options.envelope, 0.4);

  // A punch is judged against this clip, not against an absolute level: a
  // quietly recorded podcast should still get emphasis on its loudest lines.
  const samples: number[] = [];
  for (let t = 0; t < duration; t += 1 / envelope.hz) {
    samples.push(energyAt(envelope, start + t));
  }
  if (samples.length < 4) return { keyframes: [], punches: [], coverage: 0 };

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
  if (loud - median < 0.05) return { keyframes: [], punches: [], coverage: 0 };

  const trigger = median + (loud - median) * style.threshold;

  const punchSpan = style.rampSec * 2 + style.holdSec;
  const budgetSec = duration * style.maxCoverage;

  const punches: number[] = [];
  let spent = 0;
  let lastStart = -Infinity;

  for (let i = 0; i < samples.length; i++) {
    if (samples[i] < trigger) continue;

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
    coverage: round(spent / duration, 3),
  };
}

function crossesCut(from: number, to: number, cuts: number[]): boolean {
  return cuts.some((cut) => cut > from && cut < to);
}

/** Zoom at a time, linearly interpolated. Seconds from the clip start. */
export function zoomAt(plan: ZoomPlan, t: number): number {
  const { keyframes } = plan;
  if (!keyframes.length) return 1;
  if (t <= keyframes[0].t) return keyframes[0].z;
  if (t >= keyframes[keyframes.length - 1].t) return keyframes[keyframes.length - 1].z;

  for (let i = 1; i < keyframes.length; i++) {
    const a = keyframes[i - 1];
    const b = keyframes[i];
    if (t > b.t) continue;
    const span = b.t - a.t;
    if (span <= 0) return b.z;
    // Smoothstep rather than linear: a punch that starts and stops abruptly
    // looks like a glitch, and easing is what makes it read as a camera move.
    const p = (t - a.t) / span;
    const eased = p * p * (3 - 2 * p);
    return a.z + (b.z - a.z) * eased;
  }
  return 1;
}

/**
 * Carry a zoom plan across a trim.
 *
 * Keyframes are stored relative to the clip's start, so moving the start by
 * five seconds would otherwise land every punch five seconds away from the
 * moment it was planned for — the zoom emphasising a pause instead of the line.
 * `shiftSec` is how far the start moved (new start minus old start).
 *
 * Keyframes that fall outside the new clip are dropped and the edges are
 * pinned to whatever zoom the old plan had at those instants, so a punch cut
 * in half by the trim still eases out rather than jumping.
 */
export function rebaseZoomPlan(
  plan: Pick<ZoomPlan, 'keyframes'> & { punches?: number[] },
  shiftSec: number,
  newDurationSec: number,
): { keyframes: ZoomKeyframe[]; punches: number[] } | null {
  if (!plan.keyframes.length || newDurationSec <= 0) return null;

  const source: ZoomPlan = { keyframes: plan.keyframes, punches: [], coverage: 0 };
  const inside = plan.keyframes
    .map((k) => ({ t: round(k.t - shiftSec, 3), z: k.z }))
    .filter((k) => k.t > 0 && k.t < newDurationSec);

  const keyframes: ZoomKeyframe[] = [
    { t: 0, z: round(zoomAt(source, shiftSec), 4) },
    ...inside,
    { t: round(newDurationSec, 3), z: round(zoomAt(source, shiftSec + newDurationSec), 4) },
  ];

  // Nothing left that moves: say so, rather than keep a plan of flat lines.
  if (keyframes.every((k) => Math.abs(k.z - 1) < 0.005)) return null;

  const punches = (plan.punches ?? [])
    .map((p) => round(p - shiftSec, 3))
    .filter((p) => p >= 0 && p < newDurationSec);

  return { keyframes, punches };
}
