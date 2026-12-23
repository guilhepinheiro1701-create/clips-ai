/**
 * A clip's design worked out against its length, its cuts and its media: what
 * is on screen when, and where, in *output* seconds (pauses already cut,
 * before the speed change). The preview and the export both draw this.
 */
import { ASPECT_DIMENSIONS, type AspectRatio } from '@/types';
import { clamp, round } from '@/lib/utils';
import { outputDuration, toOutputTime, type TimeRange } from '@/lib/pauses';
import { reactPanels, seamAt, type ClipLayout } from '@/lib/layout';
import type { Canvas } from './art';
import { layerMotion, type LayerMotion } from './motion';
import type { BrollSegment, Design, Layer, MediaLayer, SoundClip, TimedEffect } from './schema';

/** What is known of a library item. */
export interface MediaInfo {
  kind: 'video' | 'image' | 'audio';
  width: number;
  height: number;
  durationSec: number;
  hasAudio: boolean;
}

export interface Span {
  /** Output seconds. */
  a: number;
  b: number;
}

export interface SceneBroll extends Span {
  item: BrollSegment;
  media: MediaInfo;
  rect: { x: number; y: number; w: number; h: number };
}

export interface SceneLayer extends Span {
  layer: Layer;
  media: MediaInfo | null;
  /** Size of a media layer, canvas pixels. */
  size: { w: number; h: number } | null;
  over: boolean;
  motion: LayerMotion;
}

export interface SceneSound extends Span {
  sound: SoundClip;
}

export interface Scene {
  canvas: Canvas;
  /** The whole clip in output seconds, before the speed change. */
  duration: number;
  broll: SceneBroll[];
  layers: SceneLayer[];
  effects: Array<Span & { effect: TimedEffect }>;
  sounds: SceneSound[];
  mutes: Span[];
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export function mediaLayerSize(layer: Pick<MediaLayer, 'w' | 'h' | 'fit'>, media: Pick<MediaInfo, 'width' | 'height'>, canvas: Canvas) {
  const ratio = media.width > 0 && media.height > 0 ? media.width / media.height : 1;
  let w = layer.w * canvas.width;
  let h = layer.h === null ? w / ratio : layer.h * canvas.height;
  if (layer.h !== null && layer.fit === 'contain') {
    if (w / h > ratio) w = h * ratio;
    else h = w / ratio;
  }
  return { w: even(Math.min(w, 4000)), h: even(Math.min(h, 6000)) };
}

export function buildScene(input: {
  design: Design;
  aspectRatio: AspectRatio;
  layout: ClipLayout;
  /** Clip seconds. */
  duration: number;
  removed: TimeRange[];
  media: Record<string, MediaInfo | undefined>;
}): Scene {
  const { design, duration, removed, media } = input;
  const dims = ASPECT_DIMENSIONS[input.aspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
  const canvas = { width: dims.width, height: dims.height };
  const total = removed.length ? outputDuration(duration, removed) : duration;
  const at = (t: number) => (removed.length ? toOutputTime(t, removed) : t);
  const span = (start: number, end: number | null): Span => ({
    a: round(clamp(at(Math.min(start, duration)), 0, total), 3),
    b: round(clamp(end === null ? total : at(Math.min(end, duration)), 0, total), 3),
  });
  /** A film cannot outlast itself. */
  const played = (s: Span, m: MediaInfo, from: number, speed: number): Span =>
    m.kind === 'video' ? { a: s.a, b: round(Math.min(s.b, s.a + Math.max(0, m.durationSec - from) / speed), 3) } : s;
  const seen = (s: Span) => s.b - s.a > 0.04;

  const panel = input.layout.kind === 'react' ? reactPanels(input.layout, input.aspectRatio).broll : { x: 0, y: 0, w: canvas.width, h: canvas.height };
  const pieces = [...design.broll].sort((p, q) => p.start - q.start);
  const broll = pieces.flatMap((item, i): SceneBroll[] => {
    const m = media[item.mediaId];
    if (!m || m.kind === 'audio') return [];
    // With no end it runs until the next piece.
    const s = played(span(item.start, item.end ?? pieces[i + 1]?.start ?? null), m, item.from, item.speed);
    return seen(s) ? [{ ...s, item, media: m, rect: panel }] : [];
  });

  const seam = seamAt(input.layout);
  const layers = design.layers.flatMap((layer): SceneLayer[] => {
    if (layer.hidden) return [];
    const film = layer.kind === 'image' || layer.kind === 'video';
    const m = film ? media[layer.mediaId] : null;
    if (film && (!m || m.kind === 'audio')) return [];
    let s = span(layer.start, layer.end);
    if (layer.kind === 'video' && m) s = played(s, m, layer.from, layer.speed);
    if (!seen(s)) return [];
    const y = layer.kind === 'text' && layer.anchor === 'seam' && seam !== null ? seam : layer.y;
    return [
      {
        ...s,
        layer,
        media: m ?? null,
        size: film && m ? mediaLayerSize(layer, m, canvas) : null,
        over: layer.overCaptions ?? layer.kind === 'text',
        motion: layerMotion(layer, s.b - s.a, { x: layer.x, y }),
      },
    ];
  });

  return {
    canvas,
    duration: total,
    broll,
    layers,
    effects: design.effects.flatMap((effect) => {
      const s = span(effect.start, effect.end);
      return seen(s) ? [{ ...s, effect }] : [];
    }),
    sounds: design.sounds.flatMap((sound) => {
      const m = sound.mediaId ? media[sound.mediaId] : null;
      if (sound.mediaId && (!m || !m.hasAudio)) return [];
      if (removed.some((r) => sound.start > r.start && sound.start < r.end)) return [];
      const a = at(sound.start);
      const b = Math.min(total, sound.duration === null ? total : a + sound.duration);
      return b - a > 0.02 ? [{ a: round(a, 3), b: round(b, 3), sound }] : [];
    }),
    mutes: design.voice.mutes.map((m) => span(m.start, m.end)).filter((s) => s.b - s.a > 0.01),
  };
}
