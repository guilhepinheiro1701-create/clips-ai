/**
 * The auto-zoom curve: what zoom a clip has at a moment, and how a plan moves
 * with a trim. Pure, so the editor preview (browser) and the render (ffmpeg
 * expression, render.ts) compute the very same values.
 */
import { round } from '@/lib/utils';

export interface ZoomCurveKeyframe {
  /** Seconds from the clip start. */
  t: number;
  z: number;
}

/**
 * Where a zoom closes in, as a fraction of the frame height from the top.
 * Faces sit above the middle of a reframed shot, and zooming on the exact
 * centre cut the top of heads off; 0.4 keeps the eyes where they were.
 */
export const ZOOM_ANCHOR_Y = 0.4;

/** Zoom at a time, linearly interpolated. Seconds from the clip start. */
export function zoomAt(plan: { keyframes: ZoomCurveKeyframe[]; punches?: number[]; coverage?: number }, t: number): number {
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
  plan: { keyframes: ZoomCurveKeyframe[]; punches?: number[] },
  shiftSec: number,
  newDurationSec: number,
): { keyframes: ZoomCurveKeyframe[]; punches: number[] } | null {
  if (!plan.keyframes.length || newDurationSec <= 0) return null;

  const source = { keyframes: plan.keyframes };
  const inside = plan.keyframes
    .map((k) => ({ t: round(k.t - shiftSec, 3), z: k.z }))
    .filter((k) => k.t > 0 && k.t < newDurationSec);

  const keyframes: ZoomCurveKeyframe[] = [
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
