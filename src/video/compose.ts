/**
 * The design (src/lib/design) as ffmpeg filters: b-roll, layers, effects.
 *
 * Everything runs on absolute output time `t`. For a preview of one moment
 * (`frameAt`) the graph is the same, only every stream starts at that moment,
 * so an expression over `t` gives the value it has in the finished clip.
 */
import path from 'node:path';
import { round } from '@/lib/utils';
import { borderArt, layerArt, vignetteArt } from '@/lib/design/art';
import { lookFilters, resolveLook } from '@/lib/design/look';
import { isStill, type Key } from '@/lib/design/motion';
import type { Scene, SceneBroll, SceneLayer } from '@/lib/design/scene';
import { SHAKE_ZOOM, shakePixels } from '@/lib/design/effects';
import type { Look } from '@/lib/design/schema';
import { drawArt, drawFlat, drawMask } from './layer-art';
import { buildCropExpression } from './render-expr';

export interface Compose {
  filters: string[];
  inputs: string[];
  fps: number;
  workDir: string;
  scene: Scene;
  mediaPaths: Record<string, string>;
  /** Output second of a single-frame preview, else null. */
  frameAt: number | null;
  /** Unique names for labels and files. */
  next: () => number;
}

const n = (v: number, d = 4) => String(round(v, d));

const addInput = (c: Compose, args: string[]): number => {
  const index = c.inputs.filter((a) => a === '-i').length;
  c.inputs.push(...args);
  return index;
};

/** Shown from `a` (included) to `b` (not). */
const during = (s: { a: number; b: number }) => `gte(t,${n(s.a - 0.0005)})*lt(t,${n(s.b - 0.0005)})`;

const live = (c: Compose, s: { a: number; b: number }) => c.frameAt === null || (c.frameAt >= s.a - 0.0005 && c.frameAt < s.b - 0.0005);

/** Where a stream that belongs at `s.a` starts, for this graph. */
const baseOf = (c: Compose, s: { a: number }) => (c.frameAt === null ? s.a : c.frameAt);
/**
 * A hair early: overlay shows the latest frame not *after* the picture's own,
 * and a rounded-up timestamp would miss its frame. The fine timebase is for
 * still pictures, which arrive at 1/25.
 */
const clock = (c: Compose, base: number) => `settb=1/90000,setpts=N/${c.fps}/TB+${n(Math.max(0, base - 0.0004))}/TB`;

const trackExpr = (tracks: Key[][], shift: number, join: '+' | '*', digits: number) =>
  tracks.map((keys) => `(${buildCropExpression(keys.map((k) => ({ t: k.t + shift, v: k.v })), digits)})`).join(join);

async function overlayStill(c: Compose, label: string, file: string, options: string): Promise<string> {
  const input = addInput(c, ['-i', file]);
  const out = `st${c.next()}`;
  c.filters.push(`[${label}][${input}:v]overlay=${options}[${out}]`);
  return out;
}

/** Colour for the whole picture so far. */
export async function applyLook(c: Compose, label: string, raw: Partial<Look> | null): Promise<string> {
  const look = resolveLook(raw);
  if (!look) return label;
  const list = lookFilters(look);
  if (list.length) {
    const out = `lk${c.next()}`;
    c.filters.push(`[${label}]${list.join(',')},format=yuv420p[${out}]`);
    label = out;
  }
  if (look.vignette > 0.01) {
    const file = await drawArt(vignetteArt(look.vignette, c.scene.canvas), path.join(c.workDir, `art${c.next()}.png`));
    label = await overlayStill(c, label, file, 'x=0:y=0');
  }
  return label;
}

/** A video or picture as a stream of `w` x `h` frames on output time. Ends without a label. */
function footage(
  c: Compose,
  s: { a: number; b: number },
  o: {
    file: string;
    kind: 'video' | 'image' | 'audio';
    from: number;
    speed: number;
    w: number;
    h: number;
    fit: 'cover' | 'contain';
    focusX: number;
    focusY: number;
    zoom: number;
    zoomTo: number | null;
    look: Look | null;
  },
): string {
  const { fps } = c;
  const base = baseOf(c, s);
  const chain: string[] = [];
  let source: string;
  if (o.kind === 'video') {
    const into = (base - s.a) * o.speed;
    const length = c.frameAt === null ? (s.b - s.a) * o.speed + 0.2 : 1;
    source = `[${addInput(c, ['-ss', n(o.from + into, 3), '-t', n(length, 3), '-i', o.file])}:v]`;
    chain.push(`setpts=(PTS-STARTPTS)/${n(o.speed)}+${n(Math.max(0, base - 0.0004))}/TB`, `fps=${fps}`);
  } else {
    source = `[${addInput(c, ['-i', o.file])}:v]`;
    chain.push('loop=loop=-1:size=1:start=0', clock(c, base), `trim=end=${n(c.frameAt === null ? s.b + 0.1 : base + 0.5)}`);
  }

  const moving = o.zoomTo !== null && Math.abs(o.zoomTo - o.zoom) > 0.002;
  // zoompan moves by whole pixels: a larger picture going in hides the steps.
  const over = moving ? (o.kind === 'image' ? 2 : 1.5) : 1;
  const w = Math.round((o.w * over) / 2) * 2;
  const h = Math.round((o.h * over) / 2) * 2;
  if (o.fit === 'contain') chain.push(`scale=${w}:${h}:flags=lanczos`);
  else {
    if (!moving && o.zoom > 1.001) {
      chain.push(`crop=w='iw/${n(o.zoom)}':h='ih/${n(o.zoom)}':x='(iw-ow)*${n(o.focusX)}':y='(ih-oh)*${n(o.focusY)}'`);
    }
    chain.push(
      `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos`,
      `crop=${w}:${h}:x='(iw-ow)*${n(o.focusX)}':y='(ih-oh)*${n(o.focusY)}'`,
    );
  }
  chain.push('setsar=1');
  if (moving) {
    const p = `clip((it-${n(s.a)})/${n(Math.max(0.05, s.b - s.a))},0,1)`;
    chain.push(
      `zoompan=z='${n(o.zoom)}+${n(o.zoomTo! - o.zoom)}*${p}':x='(iw-iw/zoom)*${n(o.focusX)}':y='(ih-ih/zoom)*${n(o.focusY)}':d=1:s=${o.w}x${o.h}:fps=${fps}`,
      clock(c, base),
    );
  }
  if (o.look) chain.push(...lookFilters(o.look));
  return source + chain.join(',');
}

export async function applyBroll(c: Compose, label: string, raw: Partial<Look> | null): Promise<string> {
  const look = resolveLook(raw);
  for (const piece of c.scene.broll) {
    const file = c.mediaPaths[piece.item.mediaId];
    if (!file || !live(c, piece)) continue;
    label = brollPiece(c, label, piece, file, look);
    if (look && look.vignette > 0.01) {
      const art = await drawArt(vignetteArt(look.vignette, { width: piece.rect.w, height: piece.rect.h }), path.join(c.workDir, `art${c.next()}.png`));
      label = await overlayStill(c, label, art, `x=${piece.rect.x}:y=${piece.rect.y}:enable='${during(piece)}'`);
    }
  }
  return label;
}

function brollPiece(c: Compose, label: string, piece: SceneBroll, file: string, look: Look | null): string {
  const { item, rect } = piece;
  let chain = footage(c, piece, { ...item, file, kind: piece.media.kind, w: rect.w, h: rect.h, fit: 'cover', look });
  const fade = Math.min(item.fade, (piece.b - piece.a) / 2);
  if (fade > 0.03) {
    chain += `,format=yuva420p,fade=t=in:st=${n(piece.a)}:d=${n(fade)}:alpha=1,fade=t=out:st=${n(piece.b - fade)}:d=${n(fade)}:alpha=1`;
  } else chain += ',format=yuv420p';
  const id = c.next();
  c.filters.push(`${chain}[br${id}]`);
  c.filters.push(`[${label}][br${id}]overlay=x=${rect.x}:y=${rect.y}:enable='${during(piece)}'[bo${id}]`);
  return `bo${id}`;
}

/** Flash, shake, blur, black and white, darken: over the picture, under the layers. */
export async function applyEffects(c: Compose, label: string): Promise<string> {
  const { width: W, height: H } = c.scene.canvas;
  for (const e of c.scene.effects) {
    if (!live(c, e)) continue;
    const { type, strength, color } = e.effect;
    const id = c.next();
    const out = `fx${id}`;
    const on = `enable='${during(e)}'`;
    if (type === 'blur') c.filters.push(`[${label}]gblur=sigma=${n(2 + strength * 28, 1)}:${on}[${out}]`);
    else if (type === 'bw') c.filters.push(`[${label}]hue=s=${n(1 - strength)}:${on}[${out}]`);
    else if (type === 'shake') {
      const px = shakePixels(strength);
      const w = Math.round((W * SHAKE_ZOOM) / 2) * 2;
      const h = Math.round((H * SHAKE_ZOOM) / 2) * 2;
      c.filters.push(`[${label}]split=2[sa${id}][sb${id}]`);
      c.filters.push(
        `[sb${id}]scale=${w}:${h}:flags=bilinear,crop=${W}:${H}:x='(iw-ow)/2+${n(px)}*sin(t*61)':y='(ih-oh)/2+${n(px)}*sin(t*47+1)'[sc${id}]`,
      );
      c.filters.push(`[sa${id}][sc${id}]overlay=x=0:y=0:${on}[${out}]`);
    } else {
      // A flash is brightest at once and fades to nothing; dark stays even.
      const file = await drawFlat(W, H, type === 'darken' ? '#000000' : color, path.join(c.workDir, `art${id}.png`));
      const input = addInput(c, ['-i', file]);
      const base = baseOf(c, e);
      const chain =
        type === 'darken'
          ? `format=rgba,colorchannelmixer=aa=${n(strength)}`
          : `format=rgba,colorchannelmixer=aa=${n(strength)},loop=loop=-1:size=1:start=0,${clock(c, base)},` +
            `trim=end=${n(c.frameAt === null ? e.b + 0.1 : base + 0.5)},fade=t=out:st=${n(e.a)}:d=${n(e.b - e.a)}:alpha=1`;
      c.filters.push(`[${input}:v]${chain}[fl${id}]`);
      c.filters.push(`[${label}][fl${id}]overlay=x=0:y=0:${on}[${out}]`);
    }
    label = out;
  }
  return label;
}

export async function applyLayers(c: Compose, label: string, over: boolean): Promise<string> {
  for (const item of c.scene.layers) if (item.over === over && live(c, item)) label = await drawLayer(c, label, item);
  return label;
}

async function drawLayer(c: Compose, label: string, item: SceneLayer): Promise<string> {
  const { layer, motion } = item;
  const id = c.next();
  const base = baseOf(c, item);
  const scaled = !isStill(motion.scale);
  const fades = motion.fadeIn > 0 || motion.fadeOut > 0;
  let chain: string;

  if (layer.kind === 'image' || layer.kind === 'video') {
    const file = c.mediaPaths[layer.mediaId];
    if (!file || !item.size || !item.media) return label;
    const { w, h } = item.size;
    chain = footage(c, item, {
      file,
      kind: item.media.kind,
      from: layer.kind === 'video' ? layer.from : 0,
      speed: layer.kind === 'video' ? layer.speed : 1,
      w,
      h,
      fit: layer.fit,
      focusX: layer.focusX,
      focusY: layer.focusY,
      zoom: layer.zoom,
      zoomTo: layer.zoomTo,
      look: resolveLook(layer.look),
    });
    if (layer.borderColor && layer.borderWidth > 0) {
      const border = await drawArt(borderArt(w, h, layer.radius, layer.borderColor, layer.borderWidth), path.join(c.workDir, `art${c.next()}.png`));
      const input = addInput(c, ['-i', border]);
      c.filters.push(`${chain},format=rgba[pb${id}]`, `[pb${id}][${input}:v]overlay=x=0:y=0:format=rgb[pc${id}]`);
      chain = `[pc${id}]null`;
    }
    if (layer.chromaKey) {
      chain += `,format=yuva444p,chromakey=${layer.chromaKey.color.replace('#', '0x')}:${n(layer.chromaKey.similarity)}:0.06`;
    } else if (layer.radius > 0) {
      const mask = await drawMask(w, h, layer.radius, path.join(c.workDir, `art${c.next()}.png`));
      const input = addInput(c, ['-i', mask]);
      // alphamerge replaces the alpha: a transparent picture keeps its corners square instead.
      c.filters.push(`${chain},format=rgba[ma${id}]`, `[${input}:v]format=gray[mb${id}]`, `[ma${id}][mb${id}]alphamerge[mc${id}]`);
      chain = `[mc${id}]null`;
    }
    chain += ',format=rgba';
    if (layer.rotate) chain += `,rotate=${n((layer.rotate * Math.PI) / 180, 5)}:c=none:ow='rotw(${n((layer.rotate * Math.PI) / 180, 5)})':oh='roth(${n((layer.rotate * Math.PI) / 180, 5)})'`;
  } else {
    const art = layerArt(layer, c.scene.canvas);
    if (!art) return label;
    const input = addInput(c, ['-i', await drawArt(art, path.join(c.workDir, `art${id}.png`))]);
    chain = `[${input}:v]format=rgba`;
    // One frame is enough for something that only moves; fades and pops need a stream.
    if (scaled || fades) {
      chain += `,loop=loop=-1:size=1:start=0,${clock(c, base)},trim=end=${n(c.frameAt === null ? item.b + 0.1 : base + 0.5)}`;
    }
  }

  if (layer.opacity < 0.999) chain += `,colorchannelmixer=aa=${n(layer.opacity)}`;
  if (motion.fadeIn > 0) chain += `,fade=t=in:st=${n(item.a)}:d=${n(motion.fadeIn)}:alpha=1`;
  if (motion.fadeOut > 0) chain += `,fade=t=out:st=${n(item.b - motion.fadeOut)}:d=${n(motion.fadeOut)}:alpha=1`;
  if (scaled) {
    const s = trackExpr(motion.scale, item.a, '*', 4);
    chain += `,scale=w='max(2,trunc(iw*${s}/2)*2)':h='max(2,trunc(ih*${s}/2)*2)':eval=frame:flags=bicubic`;
  } else {
    const s = motion.scale.reduce((acc, k) => acc * k[0]!.v, 1);
    if (Math.abs(s - 1) > 0.001) chain += `,scale=w='max(2,trunc(iw*${n(s)}/2)*2)':h='max(2,trunc(ih*${n(s)}/2)*2)'`;
  }
  c.filters.push(`${chain}[la${id}]`);
  const x = trackExpr(motion.x, item.a, '+', 5);
  const y = trackExpr(motion.y, item.a, '+', 5);
  c.filters.push(`[${label}][la${id}]overlay=x='(${x})*W-w/2':y='(${y})*H-h/2':eval=frame:enable='${during(item)}'[lb${id}]`);
  return `lb${id}`;
}

/** A bar that fills as the clip plays. */
export async function applyProgress(c: Compose, label: string, bar: { color: string; height: number; position: 'top' | 'bottom' }): Promise<string> {
  const { width: W, height: H } = c.scene.canvas;
  const h = Math.max(2, Math.round(bar.height / 2) * 2);
  const file = await drawFlat(W, h, bar.color, path.join(c.workDir, `art${c.next()}.png`));
  return overlayStill(c, label, file, `x='-W+W*t/${n(Math.max(0.1, c.scene.duration))}':y=${bar.position === 'top' ? 0 : H - h}:eval=frame`);
}
