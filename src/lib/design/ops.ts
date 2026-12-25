/**
 * The edits a clip can be given by name: what an AI sends to edit_clip.
 *
 * Each operation is checked on its own and says exactly what is wrong with it
 * (an unknown field, a time past the end, a missing id), because whoever sent
 * it can only fix what it is told. Everything works on a copy: one failing
 * operation leaves the clip as it was.
 */
import { z } from 'zod';
import type { AspectRatio, CaptionStyleConfig } from '@/types';
import type { EditorState } from '@/lib/editor-state';
import { DEFAULT_REACT_SHARE, layoutSupported } from '@/lib/layout';
import { mergeRanges, type TimeRange } from '@/lib/pauses';
import { DEFAULT_MUSIC } from '@/lib/music';
import { AUTO_MUSIC, isMood, MOOD_KEYS, type Mood } from '@/lib/music-moods';
import { round } from '@/lib/utils';
import { svgProblem } from './art';
import { LOOKS } from './look';
import type { MediaInfo } from './scene';
import {
  brollSchema, designSchema, effectSchema, imageLayerSchema, lookSchema, shapeLayerSchema, soundSchema, svgLayerSchema, textLayerSchema, videoLayerSchema,
  type BrollSegment, type Design, type Layer,
} from './schema';
import { TITLE_ID, titleLayer } from './title';

export interface EditContext {
  clip: { start: number; end: number; aspectRatio: AspectRatio };
  /** Everything but the design. */
  state: EditorState;
  design: Design;
  /** Changes to the clip's caption style; null puts the project's back. */
  captionStyle: Partial<CaptionStyleConfig> | null;
  rebuildCaptions: boolean;
  /** A library track in this mood, other than the one on the clip when there is a choice. */
  musicFor?: (mood: Mood) => Promise<string | null>;
  media: (id: string) => Promise<(MediaInfo & { shots?: number[]; name?: string }) | null>;
  captionPreset: (key: string) => CaptionStyleConfig | null;
  findPauses: (o: { minPauseSec: number; fillers: boolean; repeats: boolean }) => Promise<TimeRange[]>;
  /** The edit of another clip, to copy its style. */
  otherClip: (id: string) => Promise<{ state: EditorState; design: Design; captionStyle: Partial<CaptionStyleConfig> | null }>;
}

type Args = Record<string, unknown>;
type Shape = z.ZodRawShape;

const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
/** `media_id` and `mediaId` both work. */
export function camelKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelKeys);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [camel(k), camelKeys(v)]));
  return value;
}

/** Parse against a schema, naming fields that do not exist instead of dropping them. */
function check<T extends z.ZodTypeAny>(schema: T, args: Args, known?: string[]): z.infer<T> {
  const keys = known ?? (schema instanceof z.ZodObject ? Object.keys((schema as z.ZodObject<Shape>).shape) : null);
  if (keys) {
    const odd = Object.keys(args).filter((k) => !keys.includes(k));
    if (odd.length) throw new Error(`unknown field ${odd.map((k) => `"${k}"`).join(', ')}. Fields: ${keys.filter((k) => k !== 'kind').join(', ')}`);
  }
  const p = schema.safeParse(args);
  if (p.success) return p.data;
  throw new Error(p.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; '));
}

const freshId = (prefix: string, taken: Array<{ id: string }>) => {
  for (let i = 1; ; i++) if (!taken.some((t) => t.id === `${prefix}${i}`)) return `${prefix}${i}`;
};

const length = (c: EditContext) => c.clip.end - c.clip.start;

function checkTimes(c: EditContext, item: { start: number; end?: number | null }) {
  if (item.start >= length(c) - 0.05) throw new Error(`start ${item.start} is past the clip's end (${round(length(c), 2)} s). Times are clip seconds: 0 is the clip's start`);
  if (item.end != null && item.end <= item.start) throw new Error('end must be after start');
}

async function needMedia(c: EditContext, id: string, want: 'picture' | 'video' | 'sound') {
  const m = await c.media(id);
  if (!m) throw new Error(`there is no ready media "${id}": import it with import_media, or see list_media`);
  if (want === 'sound' ? !m.hasAudio : m.kind === 'audio') throw new Error(`"${m.name ?? id}" has no ${want === 'sound' ? 'sound' : 'picture'}`);
  if (want === 'video' && m.kind !== 'video') throw new Error(`"${m.name ?? id}" is a picture: use add_image`);
  return m;
}

const LAYER_SCHEMAS = { text: textLayerSchema, image: imageLayerSchema, video: videoLayerSchema, shape: shapeLayerSchema, svg: svgLayerSchema };

async function checkLayer(c: EditContext, layer: Layer) {
  checkTimes(c, layer);
  if (layer.kind === 'image') await needMedia(c, layer.mediaId, 'picture');
  if (layer.kind === 'video') {
    const m = await needMedia(c, layer.mediaId, 'video');
    if (layer.from >= m.durationSec - 0.05) throw new Error(`from ${layer.from} is past the end of that video (${round(m.durationSec, 1)} s)`);
  }
  if (layer.kind === 'svg') {
    const problem = svgProblem(layer.svg);
    if (problem) throw new Error(problem);
  }
}

const addLayer = (kind: keyof typeof LAYER_SCHEMAS) => async (c: EditContext, a: Args) => {
  const id = (a.id as string | undefined) ?? freshId(kind, c.design.layers);
  if (c.design.layers.some((l) => l.id === id)) throw new Error(`there is already a layer "${id}": use update_layer`);
  const layer = check(LAYER_SCHEMAS[kind], { ...a, id, kind }) as Layer;
  await checkLayer(c, layer);
  c.design.layers.push(layer);
  return { id };
};

const findIn = <T extends { id: string }>(list: T[], id: unknown, what: string): number => {
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) throw new Error(`there is no ${what} "${String(id)}"${list.length ? ` (there are: ${list.map((x) => x.id).join(', ')})` : ' (there are none)'}`);
  return i;
};

async function checkBroll(c: EditContext, a: Args): Promise<BrollSegment> {
  const piece = check(brollSchema, a);
  checkTimes(c, piece);
  const m = await needMedia(c, piece.mediaId, 'picture');
  if (m.kind === 'video' && piece.from >= m.durationSec - 0.05) throw new Error(`from ${piece.from} is past the end of that video (${round(m.durationSec, 1)} s)`);
  return piece;
}

const lookArgs = (a: Args) => {
  const { preset, ...rest } = a;
  if (preset !== undefined && !LOOKS[String(preset)]) throw new Error(`preset must be one of ${Object.keys(LOOKS).join(', ')}`);
  const parsed = check(lookSchema.partial(), rest);
  const given = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in rest));
  const look = { ...(preset ? LOOKS[String(preset)] : {}), ...given };
  return Object.keys(look).length ? look : null;
};

/** Cut footage from library items into pieces of about `every` seconds, one shot each. */
export function planBroll(
  items: Array<{ id: string; info: MediaInfo & { shots?: number[] } }>,
  o: { start: number; end: number; every: number },
): Array<Omit<BrollSegment, 'id'>> {
  // The shots of each item, long ones cut in several.
  const queues = items.map(({ id, info }) => {
    if (info.kind === 'image') return [{ mediaId: id, from: 0, room: Infinity, still: true }];
    const cuts = [0, ...(info.shots ?? []), info.durationSec];
    const out: Array<{ mediaId: string; from: number; room: number; still: boolean }> = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      // A frame or two in, clear of the cut itself.
      const from = cuts[i]! + (i ? 0.12 : 0);
      const room = cuts[i + 1]! - 0.08 - from;
      for (let at = 0; room - at >= Math.min(1.2, o.every); at += o.every) out.push({ mediaId: id, from: round(from + at, 2), room: Math.min(o.every, room - at), still: false });
    }
    return out.length ? out : [{ mediaId: id, from: 0, room: info.durationSec, still: false }];
  });
  // One from each in turn, so two videos alternate; around again when they run out.
  const pool: (typeof queues)[number] = [];
  for (let i = 0; i < Math.max(...queues.map((q) => q.length)); i++) for (const q of queues) if (q[i]) pool.push(q[i]!);
  const out: Array<Omit<BrollSegment, 'id'>> = [];
  let t = o.start;
  for (let i = 0; t < o.end - 0.05 && out.length < 80; i++) {
    const s = pool[i % pool.length]!;
    let len = Math.min(o.every, s.room, o.end - t);
    // No flash of a last piece: the one before it runs on if it can.
    if (o.end - t - len < 0.7 && s.room >= o.end - t) len = o.end - t;
    len = Math.max(0.3, len);
    out.push({
      mediaId: s.mediaId, start: round(t, 3), end: round(Math.min(o.end, t + len), 3), from: s.from, speed: 1, volume: 0,
      focusX: 0.5, focusY: 0.5, zoom: 1, zoomTo: s.still ? 1.12 : null, fade: 0,
    });
    t += len;
  }
  return out;
}

const at = z.number().min(0).max(36_000);

interface Operation {
  /** Fields, for the reference an AI reads. */
  help: string;
  run: (c: EditContext, a: Args) => Promise<unknown> | unknown;
}

const LAYER_FIELDS = 'start, end (null = to the end), x, y (centre, 0-1), opacity, rotate, in/out {type: fade|pop|zoom|slide-up|slide-down|slide-left|slide-right, sec}, motion [{t, x?, y?, scale?}] (t = seconds after it appears), over_captions, hidden';
const MEDIA_FIELDS = 'media_id, w, h (0-1 of the frame; without h it keeps its shape), fit cover|contain, focus_x, focus_y, zoom, zoom_to (slow zoom), radius, border_color, border_width, look {…}, chroma_key {color, similarity}';

export const OPERATIONS: Record<string, Operation> = {
  set_title: {
    help: 'The title that stays on screen: text (*word* = highlight; null removes it), preset, and any text field (style, x, y, start, end, anchor, max_lines). In stacked layouts it sits on the seam unless anchor is null.',
    run: (c, a) => {
      const i = c.design.layers.findIndex((l) => l.id === TITLE_ID);
      if (a.text === null) {
        if (i >= 0) c.design.layers.splice(i, 1);
        return { removed: true };
      }
      const old = i >= 0 && c.design.layers[i]!.kind === 'text' ? c.design.layers[i] : null;
      const base = old ?? titleLayer(String(a.text ?? ''), c.clip.aspectRatio);
      if (!base) throw new Error('text is needed');
      // Moved by hand, it leaves the seam.
      const free = a.y !== undefined && a.anchor === undefined ? { anchor: null } : {};
      // A new preset starts clean: the old one's tweaks belong to the old look.
      const style = a.preset !== undefined && a.preset !== (base as { preset?: string }).preset ? { style: {} } : {};
      const next = check(textLayerSchema, { ...base, ...free, ...style, ...a, id: TITLE_ID, kind: 'text', ...(a.style ? { style: { ...(style.style ?? (base as { style?: object }).style), ...(a.style as object) } } : {}) });
      checkTimes(c, next);
      if (i >= 0) c.design.layers[i] = next;
      else c.design.layers.push(next);
      return { id: TITLE_ID };
    },
  },
  add_text: { help: `text, preset, style {font, weight, size, color, uppercase, align, line_height, letter_spacing, skew, highlight_color, highlight_box, stroke_color, stroke_width, shadow|null, box|null}, max_width, max_lines, ${LAYER_FIELDS}`, run: addLayer('text') },
  add_image: { help: `${MEDIA_FIELDS}, ${LAYER_FIELDS}`, run: addLayer('image') },
  add_video: { help: `Picture in picture. from (second of the media), speed, volume (its own sound, 0 = silent), ${MEDIA_FIELDS}, ${LAYER_FIELDS}`, run: addLayer('video') },
  add_shape: { help: `shape rect|ellipse|ring|arrow|line (an arrow points right; rotate turns it), w, h, color, color2 (gradient), radius, thickness, ${LAYER_FIELDS}`, run: addLayer('shape') },
  add_svg: { help: `svg (your own drawing: one <svg viewBox=…>, no scripts or outside files), w, ${LAYER_FIELDS}`, run: addLayer('svg') },
  update_layer: {
    help: 'id, and the fields to change (style merges).',
    run: async (c, a) => {
      const i = findIn(c.design.layers, a.id, 'layer');
      const old = c.design.layers[i]!;
      const style = old.kind === 'text' && a.style ? { style: { ...old.style, ...(a.style as object) } } : {};
      const next = check(LAYER_SCHEMAS[old.kind], { ...old, ...a, ...style, kind: old.kind }) as Layer;
      await checkLayer(c, next);
      c.design.layers[i] = next;
      return { id: old.id };
    },
  },
  remove_layer: {
    help: 'id, or "all".',
    run: (c, a) => {
      if (a.id === 'all') return { removed: c.design.layers.splice(0).map((l) => l.id) };
      return { removed: c.design.layers.splice(findIn(c.design.layers, a.id, 'layer'), 1).map((l) => l.id) };
    },
  },
  reorder_layer: {
    help: 'id, to: "front", "back" or a position (0 = furthest back).',
    run: (c, a) => {
      const [layer] = c.design.layers.splice(findIn(c.design.layers, a.id, 'layer'), 1);
      const to = a.to === 'front' ? c.design.layers.length : a.to === 'back' ? 0 : Number(a.to);
      if (!Number.isInteger(to) || to < 0) throw new Error('to must be "front", "back" or a position');
      c.design.layers.splice(to, 0, layer!);
      return { order: c.design.layers.map((l) => l.id) };
    },
  },
  set_layout: {
    help: 'kind: full | react (speaker in one panel, b-roll in the other; share 0.25-0.75 of the height for the speaker, position top|bottom) | split (webcam over gameplay; cam_share, cam_position, cam {x,y,w,h} in source pixels, or the webcam ClipForge found). 9:16 only.',
    run: (c, a) => {
      if (a.kind === 'full') c.state.layout = { kind: 'full' };
      else if (!layoutSupported(c.clip.aspectRatio)) throw new Error('panels need a 9:16 clip');
      else if (a.kind === 'react') {
        const p = check(z.object({ kind: z.literal('react'), share: z.number().min(0.25).max(0.75).default(DEFAULT_REACT_SHARE), position: z.enum(['top', 'bottom']).default('top') }), a);
        c.state.layout = p;
      } else if (a.kind === 'split') {
        const side = z.number().min(0).max(20_000);
        const p = check(
          z.object({ kind: z.literal('split'), cam: z.object({ x: side, y: side, w: side.min(16), h: side.min(16) }).optional(), camShare: z.number().min(0.2).max(0.55).default(0.36), camPosition: z.enum(['top', 'bottom']).default('top') }),
          a,
        );
        const cam = p.cam ?? c.state.facecam ?? (c.state.layout?.kind === 'split' ? c.state.layout.cam : null);
        if (!cam) throw new Error('no webcam was found in this clip: give cam {x, y, w, h} in source pixels');
        c.state.layout = { ...p, cam };
      } else throw new Error('kind must be full, react or split');
      return c.state.layout;
    },
  },
  set_broll: {
    help: 'segments [{media_id, start, end, from, speed, volume, focus_x, focus_y, zoom, zoom_to, fade}]: replaces all b-roll. A piece without end runs until the next one. Fills the lower panel in react, the whole frame otherwise.',
    run: async (c, a) => {
      if (!Array.isArray(a.segments)) throw new Error('segments must be a list ([] removes the b-roll)');
      const out: BrollSegment[] = [];
      for (const [i, s] of (a.segments as Args[]).entries()) {
        try {
          out.push(await checkBroll(c, { ...s, id: s.id ?? freshId('b', out) }));
        } catch (err) {
          throw new Error(`segment ${i}: ${(err as Error).message}`);
        }
      }
      c.design.broll = out;
      return { ids: out.map((b) => b.id) };
    },
  },
  auto_broll: {
    help: 'media_ids [..], every (seconds a shot stays, default 4), start, end: lays shots of those videos and pictures one after another over that stretch, replacing the b-roll in it. Look at the result and fix the bad ones with update_broll.',
    run: async (c, a) => {
      const p = check(z.object({ mediaIds: z.array(z.string()).min(1).max(20), every: z.number().min(0.4).max(30).default(4), start: at.default(0), end: at.optional() }), a);
      const end = Math.min(p.end ?? length(c), length(c));
      checkTimes(c, { start: p.start, end });
      const items = [];
      for (const id of p.mediaIds) items.push({ id, info: await needMedia(c, id, 'picture') });
      const keep = c.design.broll.filter((b) => (b.end ?? Infinity) <= p.start + 0.01 || b.start >= end - 0.01);
      const added = planBroll(items, { start: p.start, end, every: p.every });
      for (const s of added) keep.push({ ...s, id: freshId('b', keep) });
      c.design.broll = keep.sort((x, y) => x.start - y.start).slice(0, 80);
      return { pieces: added.length };
    },
  },
  update_broll: {
    help: 'id, and the fields to change.',
    run: async (c, a) => {
      const i = findIn(c.design.broll, a.id, 'b-roll piece');
      c.design.broll[i] = await checkBroll(c, { ...c.design.broll[i], ...a });
      return { id: a.id };
    },
  },
  remove_broll: { help: 'id, or "all".', run: (c, a) => (a.id === 'all' ? { removed: c.design.broll.splice(0).length } : { removed: c.design.broll.splice(findIn(c.design.broll, a.id, 'b-roll piece'), 1).length }) },
  set_look: {
    help: `Colour. target clip (default) | broll; preset ${Object.keys(LOOKS).join('|')}; brightness, contrast (0.3-2), saturation (0-2), warmth (-1 to 1), sharpen, vignette (0-1). Nothing given = back to normal.`,
    run: (c, { target, ...a }) => {
      if (target !== undefined && target !== 'clip' && target !== 'broll') throw new Error('target must be clip or broll');
      const look = lookArgs(a);
      if (target === 'broll') c.design.brollLook = look;
      else c.design.look = look;
      return look ?? 'normal';
    },
  },
  add_effect: {
    help: 'type flash (color) | shake | blur | bw | darken, start, end, strength 0-1. Works on the picture, under the text.',
    run: (c, a) => {
      const e = check(effectSchema, { ...a, id: a.id ?? freshId('fx', c.design.effects) });
      checkTimes(c, e);
      c.design.effects.push(e);
      return { id: e.id };
    },
  },
  remove_effect: { help: 'id, or "all".', run: (c, a) => (a.id === 'all' ? { removed: c.design.effects.splice(0).length } : { removed: c.design.effects.splice(findIn(c.design.effects, a.id, 'effect'), 1).length }) },
  set_zooms: {
    help: 'Punch-ins on the speaker. punches [{at, zoom (1.05-2, default 1.2), hold (seconds, default 1.5)}], or keyframes [{t, z}], or constant 1-3, or auto true|false (ClipForge\'s own plan on or off).',
    run: (c, a) => {
      const p = check(
        z.object({
          punches: z.array(z.object({ at, zoom: z.number().min(1.02).max(2.5).default(1.2), hold: z.number().min(0.1).max(60).default(1.5) })).max(60).optional(),
          keyframes: z.array(z.object({ t: at, z: z.number().min(1).max(3) })).max(200).optional(),
          constant: z.number().min(1).max(3).optional(),
          auto: z.boolean().optional(),
        }),
        a,
      );
      if (p.auto !== undefined) c.state.autoZoomOff = !p.auto;
      if (p.constant !== undefined) {
        c.state.zoom = p.constant;
        c.state.autoZoomOff = true;
      }
      const keys = p.keyframes ? [...p.keyframes].sort((x, y) => x.t - y.t) : p.punches ? punchKeys(p.punches, length(c)) : null;
      if (keys) {
        c.state.autoZoom = keys.length ? { keyframes: keys, punches: p.punches?.map((x) => x.at) ?? [], manual: true } : null;
        c.state.autoZoomOff = false;
      }
      return { zooms: keys?.length ?? undefined };
    },
  },
  set_music: {
    help: `media_id (null removes it) or mood (${MOOD_KEYS.join(', ')}: picks a library track that fits), volume 0-1 (default 0.15), duck (dip under speech), duck_level, offset_sec.`,
    run: async (c, input) => {
      const { mood, ...a } = input;
      if (mood !== undefined) {
        if (!isMood(mood)) throw new Error(`Unknown mood. Use one of: ${MOOD_KEYS.join(', ')}.`);
        const picked = await c.musicFor?.(mood);
        if (!picked) throw new Error('The music library has no track for that mood yet. See list_media {kind:"audio"}.');
        Object.assign(a, { ...AUTO_MUSIC, ...a, mediaId: picked });
      }
      const music =
        a.mediaId === null
          ? null
          : check(
              z.object({ mediaId: z.string(), volume: z.number().min(0).max(1), duck: z.boolean(), duckLevel: z.number().min(0).max(1), offsetSec: at }),
              { ...DEFAULT_MUSIC, ...(c.state.audio?.music ?? {}), mediaId: c.state.audio?.music?.trackId, ...a },
              ['mediaId', 'volume', 'duck', 'duckLevel', 'offsetSec', 'trackId'],
            );
      if (music) await needMedia(c, music.mediaId, 'sound');
      c.state.audio = { ...(c.state.audio ?? {}), music: music ? { trackId: music.mediaId, volume: music.volume, duck: music.duck, duckLevel: music.duckLevel, offsetSec: music.offsetSec } : null };
      return music ?? 'no music';
    },
  },
  add_sound: {
    help: 'sfx (built in, see get_edit_reference) or media_id, start, from, duration, volume (0-4), fade_in, fade_out, duck, loop.',
    run: async (c, a) => {
      const s = check(soundSchema, { ...a, id: a.id ?? freshId('snd', c.design.sounds) }, ['id', 'sfx', 'mediaId', 'start', 'from', 'duration', 'volume', 'fadeIn', 'fadeOut', 'duck', 'loop']);
      checkTimes(c, s);
      if (s.mediaId) await needMedia(c, s.mediaId, 'sound');
      c.design.sounds.push(s);
      return { id: s.id };
    },
  },
  update_sound: {
    help: 'id, and the fields to change.',
    run: async (c, a) => {
      const i = findIn(c.design.sounds, a.id, 'sound');
      const s = check(soundSchema, { ...c.design.sounds[i], ...a });
      if (s.mediaId) await needMedia(c, s.mediaId, 'sound');
      c.design.sounds[i] = s;
      return { id: a.id };
    },
  },
  remove_sound: { help: 'id, or "all".', run: (c, a) => (a.id === 'all' ? { removed: c.design.sounds.splice(0).length } : { removed: c.design.sounds.splice(findIn(c.design.sounds, a.id, 'sound'), 1).length }) },
  set_voice: {
    help: 'The clip\'s own sound: volume (0-3), mutes [{start, end}] (replaces the list; e.g. a swear word, with add_sound sfx beep over it), denoise off|light|strong, enhance_voice, normalize, target_lufs, fade_in, fade_out.',
    run: (c, a) => {
      const p = check(
        z.object({
          volume: z.number().min(0).max(3).optional(), mutes: z.array(z.object({ start: at, end: at })).max(100).optional(),
          denoise: z.enum(['off', 'light', 'strong']).optional(), enhanceVoice: z.boolean().optional(), normalize: z.boolean().optional(),
          targetLufs: z.number().min(-24).max(-8).optional(), fadeIn: z.number().min(0).max(3).optional(), fadeOut: z.number().min(0).max(3).optional(),
        }),
        a,
      );
      c.design.voice = check(designSchema.shape.voice, { ...c.design.voice, ...(p.volume !== undefined ? { volume: p.volume } : {}), ...(p.mutes ? { mutes: p.mutes } : {}) }, ['volume', 'mutes']);
      const audio = {
        ...(p.denoise !== undefined ? { denoise: p.denoise } : {}), ...(p.enhanceVoice !== undefined ? { enhanceVoice: p.enhanceVoice } : {}),
        ...(p.normalize !== undefined ? { normalize: p.normalize } : {}), ...(p.targetLufs !== undefined ? { targetLufs: p.targetLufs } : {}),
        ...(p.fadeIn !== undefined ? { fadeInSec: p.fadeIn } : {}), ...(p.fadeOut !== undefined ? { fadeOutSec: p.fadeOut } : {}),
      };
      if (Object.keys(audio).length) c.state.audio = { ...(c.state.audio ?? {}), ...audio };
      return { volume: c.design.voice.volume, mutes: c.design.voice.mutes.length };
    },
  },
  set_captions: {
    help: 'shown true|false; preset classic|minimal|bold|viral|podcast|highlight|karaoke; style {fontFamily, fontSize, fontWeight, color, highlightColor, strokeWidth, position top|center|bottom, marginY (0-0.9 from that edge), maxCharsPerLine, maxLines, wordsPerCue, textCase, animation none|fade|pop|slide-up|karaoke|active-word|word-by-word, backgroundColor, backgroundOpacity…}; rebuild true re-splits them from the transcript (drops text corrections). Text: edit_clip_captions.',
    run: (c, a) => {
      const p = check(z.object({ shown: z.boolean().optional(), preset: z.string().optional(), style: z.record(z.unknown()).optional(), rebuild: z.boolean().optional() }), a);
      if (p.shown !== undefined) c.state.captionsOff = !p.shown;
      if (p.preset !== undefined) {
        const config = c.captionPreset(p.preset);
        if (!config) throw new Error(`there is no caption preset "${p.preset}"`);
        c.captionStyle = config;
      }
      if (p.style) c.captionStyle = { ...(c.captionStyle ?? {}), ...(p.style as Partial<CaptionStyleConfig>) };
      if (p.rebuild) c.rebuildCaptions = true;
      return { shown: !c.state.captionsOff };
    },
  },
  cut: {
    help: 'start, end: takes that stretch out of the middle of the clip. Everything after it moves up; times you give stay clip seconds, as if nothing was cut.',
    run: (c, a) => {
      const r = check(z.object({ start: at, end: at }), a);
      checkTimes(c, r);
      const ranges = mergeRanges([...cuts(c), { start: round(c.clip.start + r.start, 3), end: round(c.clip.start + Math.min(r.end, length(c)), 3) }]);
      saveCuts(c, ranges);
      return { cuts: ranges.length };
    },
  },
  uncut: {
    help: 'start, end: puts back what was cut there; nothing given puts everything back.',
    run: (c, a) => {
      const r = check(z.object({ start: at.default(0), end: at.default(36_000) }), a);
      const from = c.clip.start + r.start;
      const to = c.clip.start + r.end;
      const ranges = cuts(c).flatMap((x) => [{ start: x.start, end: Math.min(x.end, from) }, { start: Math.max(x.start, to), end: x.end }].filter((p) => p.end - p.start > 0.02));
      saveCuts(c, mergeRanges(ranges));
      return { cuts: ranges.length };
    },
  },
  remove_silences: {
    help: 'min_pause (seconds, default 0.5), fillers ("um", "éé") true|false, repeats (stutters) true|false: finds and cuts them.',
    run: async (c, a) => {
      const p = check(z.object({ minPause: z.number().min(0.25).max(3).default(0.5), fillers: z.boolean().default(false), repeats: z.boolean().default(false) }), a);
      const found = await c.findPauses({ minPauseSec: p.minPause, fillers: p.fillers, repeats: p.repeats });
      saveCuts(c, mergeRanges([...cuts(c), ...found]), p);
      return { found: found.length };
    },
  },
  set_speed: { help: 'speed 0.5-2 for the whole clip, voice kept at its pitch.', run: (c, a) => ({ speed: (c.design.speed = check(z.object({ speed: z.number().min(0.5).max(2) }), a).speed) }) },
  set_progress_bar: {
    help: 'color, height (px), position top|bottom; on false removes it.',
    run: (c, { on, ...a }) => (c.design.progress = on === false ? null : check(designSchema.shape.progress, a, ['color', 'height', 'position'])) ?? 'none',
  },
  copy_style_from: {
    help: 'clip_id: gives this clip the other one\'s layout, title look, colours, caption style, progress bar and music, keeping its own text and timing.',
    run: async (c, a) => {
      const other = await c.otherClip(check(z.object({ clipId: z.string() }), a).clipId);
      c.state.layout = other.state.layout ?? null;
      c.captionStyle = other.captionStyle;
      c.state.captionsOff = other.state.captionsOff;
      if (other.state.audio) c.state.audio = { ...other.state.audio };
      Object.assign(c.design, { look: other.design.look, brollLook: other.design.brollLook, progress: other.design.progress, speed: other.design.speed });
      const theirs = other.design.layers.find((l) => l.id === TITLE_ID);
      const mine = c.design.layers.findIndex((l) => l.id === TITLE_ID);
      const own = c.design.layers[mine];
      if (theirs?.kind === 'text' && own?.kind === 'text') c.design.layers[mine] = { ...theirs, text: own.text };
      return { copied: true };
    },
  },
};

const cuts = (c: EditContext): TimeRange[] => (c.state.pauses?.enabled ? c.state.pauses.ranges : []);
function saveCuts(c: EditContext, ranges: TimeRange[], how?: { minPause: number; fillers: boolean; repeats: boolean }) {
  const old = c.state.pauses;
  c.state.pauses = {
    enabled: ranges.length > 0,
    minPauseSec: how?.minPause ?? old?.minPauseSec ?? 0.5,
    ranges,
    ...(how ? { fillers: how.fillers, repeats: how.repeats } : { fillers: old?.fillers, repeats: old?.repeats }),
  };
}

function punchKeys(punches: Array<{ at: number; zoom: number; hold: number }>, duration: number) {
  const RAMP = 0.25;
  const keys: Array<{ t: number; z: number }> = [{ t: 0, z: 1 }];
  const sorted = [...punches].sort((a, b) => a.at - b.at);
  sorted.forEach((p, i) => {
    if (p.at >= duration) throw new Error(`the punch at ${p.at} is past the clip's end`);
    const next = sorted[i + 1]?.at ?? Infinity;
    const start = Math.max(keys[keys.length - 1]!.t, p.at);
    const up = start + RAMP;
    const down = Math.min(up + p.hold, next - RAMP);
    keys.push({ t: round(start, 3), z: 1 }, { t: round(up, 3), z: p.zoom });
    if (down > up) keys.push({ t: round(down, 3), z: p.zoom });
    keys.push({ t: round(Math.max(up, down) + RAMP, 3), z: 1 });
  });
  return keys.filter((k, i) => i === 0 || k.t > keys[i - 1]!.t || k.z !== keys[i - 1]!.z);
}

/** Run the operations in order on the context. Throws with the number and name of the one that failed. */
export async function applyOperations(c: EditContext, operations: Array<Record<string, unknown>>): Promise<unknown[]> {
  const results: unknown[] = [];
  for (const [i, raw] of operations.entries()) {
    const { op, ...rest } = raw ?? {};
    const operation = OPERATIONS[String(op)];
    if (!operation) throw new Error(`operation ${i + 1}: there is no "${String(op)}". Operations: ${Object.keys(OPERATIONS).join(', ')}`);
    try {
      results.push({ op, result: await operation.run(c, camelKeys(rest) as Args) });
    } catch (err) {
      throw new Error(`operation ${i + 1} (${String(op)}): ${(err as Error).message.replace(/\.+$/, '')}. Nothing was changed.`);
    }
  }
  return results;
}
