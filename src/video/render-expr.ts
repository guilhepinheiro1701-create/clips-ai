/** Keyframes compiled into ffmpeg expressions. */
import { joinTimes, removedAt, toOutputTime, type TimeRange } from '@/lib/pauses';
import { round } from '@/lib/utils';

/**
 * Picks the piece whose span holds `variable`: each piece applies until its
 * `until` time, the last one for ever. The ifs form a balanced tree rather
 * than a chain, because ffmpeg's expression parser gives up past a few dozen
 * nested levels: a hand-made zoom with forty keyframes failed the render
 * ("Missing ')' or too many args").
 */
function ifTree(variable: string, pieces: Array<{ until: number; expr: string }>): string {
  const tree = (lo: number, hi: number): string => {
    if (lo === hi) return pieces[lo].expr;
    const mid = (lo + hi) >> 1;
    return `if(lt(${variable},${pieces[mid].until}),${tree(lo, mid)},${tree(mid + 1, hi)})`;
  };
  return tree(0, pieces.length - 1);
}

/**
 * A zoom factor as an ffmpeg expression over `it`, the input timestamp.
 *
 * Mirrors buildCropExpression but eases each segment instead of moving
 * linearly: a punch that starts and stops abruptly reads as a glitch rather
 * than as a camera move. The smoothstep here is the same curve the planner's
 * zoomAt uses, so the preview and the render agree.
 */
export function buildZoomExpression(
  keyframes: Array<{ t: number; z: number }>,
  precision = 4,
): string {
  if (!keyframes.length) return '1';
  if (keyframes.length === 1) return String(round(keyframes[0].z, precision));

  const kfs = [...keyframes].sort((a, b) => a.t - b.t);
  // One piece per span (ending at `until`), then the last value for ever.
  const pieces: Array<{ until: number; expr: string }> = [];
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    const span = round(b.t - a.t, 4);
    if (span <= 0.0001) continue;

    const from = round(a.z, precision);
    const delta = round(b.z - a.z, precision);
    // p = (it - a.t) / span, eased with p*p*(3-2p).
    const p = `((it-${round(a.t, 4)})/${span})`;
    const eased = `(${p}*${p}*(3-2*${p}))`;
    pieces.push({ until: round(b.t, 4), expr: delta === 0 ? String(from) : `${from}+${delta}*${eased}` });
  }
  pieces.push({ until: Infinity, expr: String(round(kfs[kfs.length - 1].z, precision)) });

  return ifTree('it', pieces);
}

/**
 * The crop path on the output clock: one knot per keyframe of the plan, and a
 * pair at every removed pause, where the source jumps.
 *
 * The path used to be sampled twice a second (every 0.8 s in a long clip) and
 * eased between the samples, which turned each cut of the camera into a slide
 * across it. The preview never did that. With the plan's own keyframes as
 * knots, `buildCropExpression` draws the very curve `windowAt` does.
 */
export function cropKnots<T>(
  keyTimes: number[],
  clip: { start: number; duration: number; outDuration: number; removed: TimeRange[]; fps: number },
  valueAt: (sourceTime: number) => T,
): Array<{ t: number; v: T }> {
  const { start, duration, outDuration, removed } = clip;
  // Putting the video on its output rate moves a frame by up to half a frame.
  // Turning that much early keeps the crop and the picture's cut together.
  const lead = 0.5 / clip.fps - 0.002;
  const points = [{ t: 0, at: 0 }];
  for (const k of keyTimes) {
    const at = k - start;
    if (at > 0 && at < duration && !removedAt(at, removed)) points.push({ t: toOutputTime(at, removed) - lead, at });
  }
  for (const [i, t] of joinTimes(removed).entries()) {
    points.push({ t: t - lead - 0.001, at: removed[i].start }, { t: t - lead, at: removed[i].end });
  }
  points.sort((a, b) => a.t - b.t || a.at - b.at);

  const knots: Array<{ t: number; v: T }> = [];
  for (const p of points) {
    if (p.t >= outDuration) break;
    const knot = { t: round(Math.max(0, p.t), 4), v: valueAt(start + p.at) };
    const last = knots[knots.length - 1];
    if (last && knot.t - last.t < 0.0005) knots[knots.length - 1] = { t: last.t, v: knot.v };
    else knots.push(knot);
  }
  knots.push({ t: round(outDuration, 4), v: valueAt(start + duration) });
  return knots;
}

/**
 * Compile a keyframed axis into an ffmpeg expression over `t`.
 *
 * Eased interpolation between keyframes, holding the first value before them
 * and the last after. `t` inside the filter is *output* time (0 at the start
 * of the trimmed clip), so keyframe times are rebased before they get here.
 */
export function buildCropExpression(
  keyframes: Array<{ t: number; v: number }>,
  precision = 2,
): string {
  if (!keyframes.length) return '0';
  if (keyframes.length === 1) return String(round(keyframes[0].v, precision));

  const kfs = [...keyframes].sort((a, b) => a.t - b.t);
  const first = kfs[0];
  // Before the first keyframe, hold the first value.
  const pieces: Array<{ until: number; expr: string }> = [
    { until: round(first.t, 4), expr: String(round(first.v, precision)) },
  ];
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    const span = round(b.t - a.t, 4);
    if (span <= 0.0001) continue;

    if (a.v === b.v) {
      pieces.push({ until: round(b.t, 4), expr: String(round(a.v, precision)) });
      continue;
    }
    // Smoothstep between the two keyframes: p = (t-a)/span, eased.
    const p = `((t-${round(a.t, 4)})/${span})`;
    const eased = `(${p}*${p}*(3-2*${p}))`;
    pieces.push({
      until: round(b.t, 4),
      expr: `(${round(a.v, precision)}+(${round(b.v - a.v, precision)})*${eased})`,
    });
  }
  pieces.push({ until: Infinity, expr: String(round(kfs[kfs.length - 1].v, precision)) });
  return ifTree('t', pieces);
}
