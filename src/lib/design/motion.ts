/**
 * How a layer moves, as tracks of keyframes that the preview samples and the
 * export compiles into ffmpeg expressions. One smoothstep curve on both sides
 * (the same one the reframe and the zoom use), so a pop pops alike.
 */
import { clamp, round } from '@/lib/utils';
import type { Layer } from './schema';

export interface Key {
  t: number;
  v: number;
}

export interface LayerMotion {
  /** Added together: 0-1 of the frame. */
  x: Key[][];
  y: Key[][];
  /** Multiplied together. */
  scale: Key[][];
  /** Linear fades, seconds. */
  fadeIn: number;
  fadeOut: number;
}

/** How far a slide travels, 0-1 of the frame. */
const SLIDE = 0.22;

/** A track's value at `t`: held before the first key and after the last, eased between. */
export function sampleTrack(keys: Key[], t: number): number {
  if (!keys.length) return 0;
  if (t <= keys[0]!.t) return keys[0]!.v;
  for (let i = 0; i + 1 < keys.length; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (t < b.t) {
      const p = clamp((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1);
      return a.v + (b.v - a.v) * p * p * (3 - 2 * p);
    }
  }
  return keys[keys.length - 1]!.v;
}

/**
 * The tracks of a layer that is on screen for `duration` seconds. Times are
 * seconds since it appeared; `x` and `y` are where it rests.
 */
export function layerMotion(
  layer: Pick<Layer, 'x' | 'y' | 'in' | 'out' | 'motion'>,
  duration: number,
  at: { x: number; y: number } = layer,
): LayerMotion {
  const keys = [...layer.motion].sort((a, b) => a.t - b.t);
  const own = (pick: 'x' | 'y' | 'scale', rest: number): Key[] => {
    const set = keys.filter((k) => k[pick] !== undefined).map((k) => ({ t: k.t, v: k[pick]! }));
    if (!set.length) return [{ t: 0, v: rest }];
    return set[0]!.t > 0.01 ? [{ t: 0, v: rest }, ...set] : set;
  };
  const out: LayerMotion = { x: [own('x', at.x)], y: [own('y', at.y)], scale: [own('scale', 1)], fadeIn: 0, fadeOut: 0 };

  const apply = (type: string, sec: number, entering: boolean) => {
    if (type === 'none') return;
    const d = Math.min(sec, duration / 2);
    if (d < 0.03) return;
    // Written for the entrance; the exit is the same thing played backwards.
    const track = (points: Array<[number, number]>): Key[] =>
      entering
        ? points.map(([p, v]) => ({ t: round(p * d, 4), v }))
        : [...points].reverse().map(([p, v]) => ({ t: round(duration - p * d, 4), v }));
    let fade = d;
    if (type === 'pop') {
      out.scale.push(track([[0, 0.55], [0.62, 1.07], [1, 1]]));
      fade = d * 0.4;
    } else if (type === 'zoom') {
      out.scale.push(track([[0, 1.45], [1, 1]]));
    } else if (type === 'slide-up') out.y.push(track([[0, SLIDE], [1, 0]]));
    else if (type === 'slide-down') out.y.push(track([[0, -SLIDE], [1, 0]]));
    else if (type === 'slide-left') out.x.push(track([[0, SLIDE], [1, 0]]));
    else if (type === 'slide-right') out.x.push(track([[0, -SLIDE], [1, 0]]));
    if (entering) out.fadeIn = round(fade, 3);
    else out.fadeOut = round(fade, 3);
  };
  if (layer.in) apply(layer.in.type, layer.in.sec, true);
  if (layer.out) apply(layer.out.type, layer.out.sec, false);
  return out;
}

export interface Pose {
  x: number;
  y: number;
  scale: number;
  opacity: number;
}

export function poseAt(motion: LayerMotion, t: number, duration: number): Pose {
  const sum = (tracks: Key[][]) => tracks.reduce((acc, k) => acc + sampleTrack(k, t), 0);
  const fadeIn = motion.fadeIn ? clamp(t / motion.fadeIn, 0, 1) : 1;
  const fadeOut = motion.fadeOut ? clamp((duration - t) / motion.fadeOut, 0, 1) : 1;
  return {
    x: sum(motion.x),
    y: sum(motion.y),
    scale: motion.scale.reduce((acc, k) => acc * sampleTrack(k, t), 1),
    opacity: Math.min(fadeIn, fadeOut),
  };
}

export const isStill = (tracks: Key[][]) => tracks.every((k) => k.every((p) => Math.abs(p.v - k[0]!.v) < 1e-6));
