/**
 * Auto-reframing.
 *
 * Turning a 16:9 source into 9:16 is not a centre crop — the speaker is rarely
 * in the centre, and when they move the crop has to follow. This module plans
 * that motion:
 *
 *   detections (per sampled frame)
 *     → per-frame target centres
 *     → temporal smoothing (so the crop glides instead of jittering)
 *     → keyframe reduction (so the ffmpeg filter graph stays small)
 *
 * The output is a list of crop windows in *source pixel space*, which the
 * renderer turns into an animated `crop` filter.
 */
import type { AspectRatio, DetectedFace, ReframeKeyframe, ReframePlan } from '@/types';
import { clamp, round } from '@/lib/utils';

export const ASPECT_VALUE: Record<AspectRatio, number> = {
  '9:16': 9 / 16,
  '1:1': 1,
  '16:9': 16 / 9,
};

/**
 * The largest crop window of the target aspect that fits inside the source.
 * Everything else is a translation of this box.
 */
export function cropSizeFor(
  sourceWidth: number,
  sourceHeight: number,
  aspect: AspectRatio,
): { width: number; height: number } {
  const target = ASPECT_VALUE[aspect];
  const sourceAspect = sourceWidth / sourceHeight;

  let width: number;
  let height: number;

  if (sourceAspect > target) {
    // Source is wider than the target: full height, crop the sides.
    height = sourceHeight;
    width = sourceHeight * target;
  } else {
    // Source is taller: full width, crop top/bottom.
    width = sourceWidth;
    height = sourceWidth / target;
  }

  // ffmpeg's crop filter and H.264 both want even dimensions.
  return {
    width: Math.max(2, Math.floor(width / 2) * 2),
    height: Math.max(2, Math.floor(height / 2) * 2),
  };
}

/** Clamp a crop window so it stays fully inside the frame. */
export function clampWindow(
  centerX: number,
  centerY: number,
  cropWidth: number,
  cropHeight: number,
  sourceWidth: number,
  sourceHeight: number,
): { x: number; y: number } {
  const halfW = cropWidth / 2;
  const halfH = cropHeight / 2;
  const cx = clamp(centerX, halfW, Math.max(halfW, sourceWidth - halfW));
  const cy = clamp(centerY, halfH, Math.max(halfH, sourceHeight - halfH));
  return {
    x: Math.max(0, Math.min(sourceWidth - cropWidth, Math.round(cx - halfW))),
    y: Math.max(0, Math.min(sourceHeight - cropHeight, Math.round(cy - halfH))),
  };
}

/**
 * Pick the subject centre for one timestamp.
 *
 * With several faces we bias towards the one that is speaking, then towards
 * the largest, then towards the most confident — but we also pull the window
 * towards the *group* centroid so a two-person interview keeps both in frame
 * when they fit.
 */
export function subjectCenter(
  faces: DetectedFace[],
  sourceWidth: number,
  sourceHeight: number,
  cropWidth: number,
): { x: number; y: number } | null {
  if (!faces.length) return null;

  const scored = faces.map((f) => ({
    f,
    weight: (f.speaking ? 2.2 : 1) * (f.w * f.h) * (0.4 + f.confidence * 0.6),
  }));
  scored.sort((a, b) => b.weight - a.weight);

  const primary = scored[0].f;
  const primaryX = (primary.x + primary.w / 2) * sourceWidth;
  // Faces sit best slightly above centre — the classic headroom rule.
  const primaryY = (primary.y + primary.h / 2) * sourceHeight - sourceHeight * 0.04;

  // Would including everyone still fit inside the crop width?
  const minX = Math.min(...faces.map((f) => f.x)) * sourceWidth;
  const maxX = Math.max(...faces.map((f) => (f.x + f.w))) * sourceWidth;
  if (faces.length > 1 && maxX - minX <= cropWidth * 0.92) {
    return { x: (minX + maxX) / 2, y: primaryY };
  }

  return { x: primaryX, y: primaryY };
}

/**
 * Exponential smoothing plus a dead zone.
 *
 * The dead zone is what stops the crop from twitching at every small head
 * movement: the window only starts moving once the subject has drifted more
 * than `deadZone` of the crop width away from where the window is pointing.
 */
export function smoothPath(
  raw: Array<{ t: number; x: number; y: number }>,
  options: { alpha?: number; deadZoneX?: number; deadZoneY?: number; cropWidth: number; cropHeight: number },
): Array<{ t: number; x: number; y: number }> {
  const { alpha = 0.16, deadZoneX = 0.08, deadZoneY = 0.1, cropWidth, cropHeight } = options;
  if (!raw.length) return [];

  const thresholdX = cropWidth * deadZoneX;
  const thresholdY = cropHeight * deadZoneY;

  const out: Array<{ t: number; x: number; y: number }> = [];
  let curX = raw[0].x;
  let curY = raw[0].y;

  for (const point of raw) {
    const dx = point.x - curX;
    const dy = point.y - curY;

    // Inside the dead zone we hold still; outside it we ease towards the
    // target, and the further away it is the faster we move.
    if (Math.abs(dx) > thresholdX) {
      const excess = Math.abs(dx) - thresholdX;
      curX += Math.sign(dx) * excess * Math.min(1, alpha * (1 + excess / thresholdX));
    }
    if (Math.abs(dy) > thresholdY) {
      const excess = Math.abs(dy) - thresholdY;
      curY += Math.sign(dy) * excess * Math.min(1, alpha * (1 + excess / thresholdY));
    }

    out.push({ t: point.t, x: curX, y: curY });
  }

  return out;
}

/**
 * Drop keyframes that a linear interpolation would already reproduce.
 * (Ramer-Douglas-Peucker in 1D on each axis, unioned.)
 */
export function reduceKeyframes(
  path: Array<{ t: number; x: number; y: number }>,
  tolerancePx: number,
  maxKeyframes = 60,
): Array<{ t: number; x: number; y: number }> {
  if (path.length <= 2) return path;

  const keep = new Set<number>([0, path.length - 1]);

  const simplify = (start: number, end: number, axis: 'x' | 'y') => {
    if (end <= start + 1) return;
    const a = path[start];
    const b = path[end];
    const span = b.t - a.t;

    let worstIdx = -1;
    let worstErr = tolerancePx;

    for (let i = start + 1; i < end; i++) {
      const p = path[i];
      const ratio = span === 0 ? 0 : (p.t - a.t) / span;
      const expected = a[axis] + (b[axis] - a[axis]) * ratio;
      const err = Math.abs(p[axis] - expected);
      if (err > worstErr) {
        worstErr = err;
        worstIdx = i;
      }
    }

    if (worstIdx === -1) return;
    keep.add(worstIdx);
    simplify(start, worstIdx, axis);
    simplify(worstIdx, end, axis);
  };

  simplify(0, path.length - 1, 'x');
  simplify(0, path.length - 1, 'y');

  let indices = [...keep].sort((a, b) => a - b);

  // Hard cap: an over-long filter graph is slow to build and slow to run.
  if (indices.length > maxKeyframes) {
    const stride = indices.length / maxKeyframes;
    const trimmed: number[] = [];
    for (let i = 0; i < maxKeyframes; i++) trimmed.push(indices[Math.floor(i * stride)]);
    if (trimmed[trimmed.length - 1] !== indices[indices.length - 1]) {
      trimmed[trimmed.length - 1] = indices[indices.length - 1];
    }
    indices = trimmed;
  }

  return indices.map((i) => path[i]);
}

interface Track {
  faces: DetectedFace[];
  lastX: number;
  lastT: number;
  score: number;
}

/**
 * Follow each person through one shot.
 *
 * A face belongs to the track whose last position is nearest, within an
 * eighth of the frame; people at a table barely move, and a moving subject
 * moves less than that between two samples.
 */
export function buildTracks(faces: DetectedFace[]): Track[] {
  const tracks: Track[] = [];
  const byTime = new Map<number, DetectedFace[]>();
  for (const f of faces) {
    const key = round(f.t, 2);
    const list = byTime.get(key);
    if (list) list.push(f);
    else byTime.set(key, [f]);
  }
  for (const [, frame] of [...byTime.entries()].sort((a, b) => a[0] - b[0])) {
    const taken = new Set<Track>();
    // Big faces first: they are the people, the small ones may be a poster.
    for (const f of [...frame].sort((a, b) => b.w * b.h - a.w * a.h)) {
      const cx = f.x + f.w / 2;
      let best: Track | null = null;
      let bestDist = 0.125;
      for (const track of tracks) {
        if (taken.has(track)) continue;
        const dist = Math.abs(track.lastX - cx);
        if (dist < bestDist) {
          bestDist = dist;
          best = track;
        }
      }
      if (!best) {
        best = { faces: [], lastX: cx, lastT: f.t, score: 0 };
        tracks.push(best);
      }
      best.faces.push(f);
      best.lastX = cx;
      best.lastT = f.t;
      best.score += (f.speaking ? 2.2 : 1) * f.w * f.h * (0.4 + f.confidence * 0.6);
      taken.add(best);
    }
  }
  return tracks;
}

/**
 * The raw target path for one shot.
 *
 * Picking the biggest face frame by frame made the crop hop between people of
 * about the same size, and the smoothing then parked it on the empty table
 * between them. Instead the shot settles on whom to frame once: everyone, when
 * they fit side by side; otherwise the most prominent person, held for the
 * whole shot.
 */
function shotPath(
  faces: DetectedFace[],
  sourceWidth: number,
  sourceHeight: number,
  cropWidth: number,
): Array<{ t: number; x: number; y: number }> {
  if (!faces.length) return [];
  const byTime = new Map<number, DetectedFace[]>();
  for (const f of faces) {
    const key = round(f.t, 2);
    byTime.set(key, [...(byTime.get(key) ?? []), f]);
  }
  const times = byTime.size;

  // One subject at a time (a talking head, a moving player): follow it frame
  // by frame. It can cross the screen faster than tracks would hold together.
  const counts = [...byTime.values()].map((list) => list.length).sort((a, b) => a - b);
  if (counts[Math.floor(counts.length / 2)] < 2) {
    const path: Array<{ t: number; x: number; y: number }> = [];
    for (const [t, list] of [...byTime.entries()].sort((a, b) => a[0] - b[0])) {
      const centre = subjectCenter(list, sourceWidth, sourceHeight, cropWidth);
      if (centre) path.push({ t, ...centre });
    }
    return path;
  }
  // A face seen in under a third of the samples is a false hit or a passer-by.
  const tracks = buildTracks(faces).filter((tr) => tr.faces.length >= Math.max(1, times * 0.3));
  if (!tracks.length) return [];
  tracks.sort((a, b) => b.score - a.score);

  const centreY = (f: DetectedFace) => (f.y + f.h / 2) * sourceHeight - sourceHeight * 0.04;
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

  const minX = Math.min(...tracks.map((tr) => median(tr.faces.map((f) => f.x)))) * sourceWidth;
  const maxX = Math.max(...tracks.map((tr) => median(tr.faces.map((f) => f.x + f.w)))) * sourceWidth;
  if (tracks.length > 1 && maxX - minX <= cropWidth * 0.92) {
    // Everyone fits: frame the group, sample by sample, so a group that
    // moves together is still followed.
    const kept = new Set(tracks.flatMap((tr) => tr.faces));
    const path: Array<{ t: number; x: number; y: number }> = [];
    for (const [t, list] of [...byTime.entries()].sort((a, b) => a[0] - b[0])) {
      const present = list.filter((f) => kept.has(f));
      if (!present.length) continue;
      const lo = Math.min(...present.map((f) => f.x)) * sourceWidth;
      const hi = Math.max(...present.map((f) => f.x + f.w)) * sourceWidth;
      const lead = present.find((f) => tracks[0].faces.includes(f)) ?? present[0];
      path.push({ t, x: (lo + hi) / 2, y: centreY(lead) });
    }
    return path;
  }

  const main = tracks[0];
  return main.faces.map((f) => ({ t: round(f.t, 2), x: (f.x + f.w / 2) * sourceWidth, y: centreY(f) }));
}

export interface ReframeOptions {
  aspectRatio: AspectRatio;
  sourceWidth: number;
  sourceHeight: number;
  /** Detections across the clip. May be empty. */
  detections: DetectedFace[];
  /** Clip bounds in source time. */
  start: number;
  end: number;
  /** Smoothing aggressiveness, 0-1. */
  smoothing?: number;
  tolerancePx?: number;
  /** Scene cut times in source seconds; the crop jumps at each instead of panning. */
  sceneCuts?: number[];
}

/**
 * Plan the crop motion for a clip.
 * Falls back to a static, slightly-above-centre window when there is nothing
 * to track — which still looks better than a dead centre crop for talking
 * heads, because faces sit high in the frame.
 */
export function planReframe(options: ReframeOptions): ReframePlan {
  const {
    aspectRatio,
    sourceWidth,
    sourceHeight,
    detections,
    start,
    end,
    smoothing = 0.16,
    tolerancePx,
    sceneCuts = [],
  } = options;

  const crop = cropSizeFor(sourceWidth, sourceHeight, aspectRatio);
  const tolerance = tolerancePx ?? Math.max(4, crop.width * 0.012);

  // No crop needed: the source already matches the target aspect.
  const needsCrop = crop.width < sourceWidth - 1 || crop.height < sourceHeight - 1;

  const inRange = detections
    .filter((d) => d.t >= start - 0.5 && d.t <= end + 0.5)
    .sort((a, b) => a.t - b.t);

  if (!needsCrop || !inRange.length) {
    const centerY = sourceHeight * (needsCrop ? 0.44 : 0.5);
    const { x, y } = clampWindow(sourceWidth / 2, centerY, crop.width, crop.height, sourceWidth, sourceHeight);
    return {
      aspectRatio,
      sourceWidth,
      sourceHeight,
      strategy: 'center',
      keyframes: [{ t: round(start, 3), x, y, w: crop.width, h: crop.height }],
    };
  }

  // Each shot (the stretch between two scene cuts) is framed on its own, and
  // the crop jumps at the cut instead of gliding into the next shot: a pan
  // across a cut reads as a mistake, and the people are somewhere else anyway.
  const cuts = [...new Set(sceneCuts.filter((c) => c > start + 0.25 && c < end - 0.25))].sort((a, b) => a - b);
  const bounds = [start, ...cuts, end];
  const perShotMax = Math.max(4, Math.floor(60 / (bounds.length - 1)));

  const keyframes: ReframeKeyframe[] = [];
  let previous: { x: number; y: number } | null = null;
  for (let i = 0; i < bounds.length - 1; i++) {
    const from = bounds[i];
    const to = bounds[i + 1];
    const shot = inRange.filter((d) => d.t >= from - (i === 0 ? 0.5 : 0) && d.t < to + (i === bounds.length - 2 ? 0.5 : 0));
    const rawPath = shotPath(shot, sourceWidth, sourceHeight, crop.width);
    let path: Array<{ t: number; x: number; y: number }>;
    if (!rawPath.length) {
      // Nobody found in this shot: hold where the last shot was, or sit just
      // above centre.
      const hold = previous ?? { x: sourceWidth / 2, y: sourceHeight * 0.44 };
      path = [{ t: from, ...hold }];
    } else {
      if (rawPath[0].t > from) rawPath.unshift({ ...rawPath[0], t: from });
      if (rawPath[rawPath.length - 1].t < to) rawPath.push({ ...rawPath[rawPath.length - 1], t: to });
      const smoothed = smoothPath(rawPath, {
        alpha: clamp(smoothing, 0.02, 0.9),
        cropWidth: crop.width,
        cropHeight: crop.height,
      });
      path = reduceKeyframes(smoothed, tolerance, perShotMax).map((p) => ({ ...p, t: clamp(p.t, from, to) }));
    }

    for (const [j, p] of path.entries()) {
      const { x, y } = clampWindow(p.x, p.y, crop.width, crop.height, sourceWidth, sourceHeight);
      const last = keyframes[keyframes.length - 1];
      // The first point of a later shot: repeat the old window a moment
      // before the cut so the crop snaps there instead of easing across.
      if (j === 0 && last) {
        if (last.x === x && last.y === y) continue;
        const before = round(from - 0.001, 3);
        if (last.t < before) keyframes.push({ ...last, t: before });
        else if ((keyframes[keyframes.length - 2]?.t ?? -Infinity) < before) last.t = before;
      }
      const t = round(p.t, 3);
      if (last && t <= last.t) {
        Object.assign(keyframes[keyframes.length - 1], { x, y });
        continue;
      }
      keyframes.push({ t, x, y, w: crop.width, h: crop.height });
    }
    const tail = path[path.length - 1];
    previous = { x: tail.x, y: tail.y };
  }

  if (!inRange.some((d) => d.t >= start && d.t <= end) && keyframes.every((k) => k.x === keyframes[0].x)) {
    return { aspectRatio, sourceWidth, sourceHeight, strategy: 'center', keyframes: keyframes.slice(0, 1) };
  }

  const speaking = inRange.some((d) => d.speaking);
  return {
    aspectRatio,
    sourceWidth,
    sourceHeight,
    strategy: speaking ? 'speaker-tracking' : 'face-tracking',
    keyframes,
  };
}

/** The interpolated crop window at time `t`. Used by preview and renderer alike. */
export function windowAt(plan: ReframePlan, t: number): ReframeKeyframe {
  const kfs = plan.keyframes;
  if (!kfs.length) {
    const crop = cropSizeFor(plan.sourceWidth, plan.sourceHeight, plan.aspectRatio);
    return { t, x: Math.round((plan.sourceWidth - crop.width) / 2), y: 0, w: crop.width, h: crop.height };
  }
  if (kfs.length === 1 || t <= kfs[0].t) return { ...kfs[0], t };
  if (t >= kfs[kfs.length - 1].t) return { ...kfs[kfs.length - 1], t };

  let lo = 0;
  let hi = kfs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (kfs[mid].t <= t) lo = mid;
    else hi = mid;
  }

  const a = kfs[lo];
  const b = kfs[hi];
  const span = b.t - a.t;
  const r = span === 0 ? 0 : (t - a.t) / span;
  // Smoothstep: the crop eases in and out of each move rather than snapping.
  const e = r * r * (3 - 2 * r);

  return {
    t,
    x: Math.round(a.x + (b.x - a.x) * e),
    y: Math.round(a.y + (b.y - a.y) * e),
    w: a.w,
    h: a.h,
  };
}

/** Manual override: a single static window from a normalised centre point. */
export function manualPlan(
  sourceWidth: number,
  sourceHeight: number,
  aspectRatio: AspectRatio,
  centerXNorm: number,
  centerYNorm: number,
  startTime = 0,
): ReframePlan {
  const crop = cropSizeFor(sourceWidth, sourceHeight, aspectRatio);
  const { x, y } = clampWindow(
    centerXNorm * sourceWidth,
    centerYNorm * sourceHeight,
    crop.width,
    crop.height,
    sourceWidth,
    sourceHeight,
  );
  return {
    aspectRatio,
    sourceWidth,
    sourceHeight,
    strategy: 'manual',
    keyframes: [{ t: round(startTime, 3), x, y, w: crop.width, h: crop.height }],
  };
}
