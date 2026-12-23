/**
 * What an editor (a person, or an AI over MCP) can lay on a clip: layers,
 * b-roll, colour, timed effects, sounds, speed. Stored whole under
 * `editorState.design`, validated here, drawn by src/lib/design/* in the
 * preview and by src/video/compose.ts in the export.
 *
 * Times are clip seconds: 0 is the clip's start, before pauses are cut and
 * before the speed changes. `end: null` means "until the clip ends". Positions
 * are 0-1 of the frame and name the centre of the thing.
 */
import { z } from 'zod';
import { SFX_NAMES } from '@/lib/sfx';
import { TEXT_FONTS, TEXT_PRESET_KEYS } from './text';

const id = z.string().trim().min(1).max(60);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colours are #RRGGBB.');
const start = z.number().min(0).max(36_000);
const end = z.number().min(0).max(36_000).nullable().default(null);
const unit = z.number().min(0).max(1);
/** Things may sit partly outside the frame. */
const place = z.number().min(-1).max(2);

export const ANIMATIONS = ['none', 'fade', 'pop', 'zoom', 'slide-up', 'slide-down', 'slide-left', 'slide-right'] as const;
export type AnimationName = (typeof ANIMATIONS)[number];

const animation = z.object({ type: z.enum(ANIMATIONS), sec: z.number().min(0.05).max(3).default(0.3) });

const motionKey = z.object({
  /** Seconds after the layer appears. */
  t: z.number().min(0).max(36_000),
  x: place.optional(),
  y: place.optional(),
  scale: z.number().min(0.05).max(6).optional(),
});

const layerBase = {
  id,
  name: z.string().trim().max(80).optional(),
  start: start.default(0),
  end,
  x: place.default(0.5),
  y: place.default(0.5),
  opacity: unit.default(1),
  rotate: z.number().min(-360).max(360).default(0),
  in: animation.nullable().default(null),
  out: animation.nullable().default(null),
  /** Position and size over time, on top of `in` and `out`. */
  motion: z.array(motionKey).max(40).default([]),
  /** Drawn over the captions (text is by default) or under them. */
  overCaptions: z.boolean().optional(),
  hidden: z.boolean().default(false),
};

export const lookSchema = z.object({
  brightness: z.number().min(0.3).max(2).default(1),
  contrast: z.number().min(0.3).max(2).default(1),
  saturation: z.number().min(0).max(2).default(1),
  /** -1 cold, 1 warm. */
  warmth: z.number().min(-1).max(1).default(0),
  sharpen: unit.default(0),
  vignette: unit.default(0),
});
export type Look = z.infer<typeof lookSchema>;

const textStyle = z
  .object({
    font: z.enum(TEXT_FONTS),
    weight: z.number().int().min(100).max(900),
    size: z.number().min(12).max(400),
    color,
    uppercase: z.boolean(),
    align: z.enum(['left', 'center', 'right']),
    lineHeight: z.number().min(0.7).max(3),
    letterSpacing: z.number().min(-10).max(60),
    skew: z.number().min(-30).max(30),
    highlightColor: color,
    highlightBox: color.nullable(),
    strokeColor: color,
    strokeWidth: z.number().min(0).max(60),
    shadow: z
      .object({ color, opacity: unit, blur: z.number().min(0).max(120), dx: z.number().min(-120).max(120), dy: z.number().min(-120).max(120) })
      .partial()
      .nullable(),
    box: z
      .object({
        color,
        color2: color.nullable(),
        opacity: unit,
        mode: z.enum(['line', 'block']),
        padX: z.number().min(0).max(3),
        padY: z.number().min(0).max(3),
        radius: z.number().min(0).max(3),
        borderColor: color.nullable(),
        borderWidth: z.number().min(0).max(40),
      })
      .partial()
      .nullable(),
  })
  .partial();

export const textLayerSchema = z.object({
  ...layerBase,
  kind: z.literal('text'),
  text: z.string().trim().min(1).max(500),
  preset: z.enum(TEXT_PRESET_KEYS).default('placa'),
  style: textStyle.default({}),
  /** Widest the block may be, 0-1 of the frame. */
  maxWidth: z.number().min(0.1).max(1).default(0.86),
  maxLines: z.number().int().min(1).max(12).default(4),
  /** Keep it on the line between the two panels of a stacked layout. */
  anchor: z.enum(['seam']).nullable().default(null),
});
export type TextLayer = z.infer<typeof textLayerSchema>;

const mediaBox = {
  mediaId: id,
  /** 0-1 of the frame. Without `h` the height follows the picture. */
  w: z.number().min(0.01).max(3).default(1),
  h: z.number().min(0.01).max(3).nullable().default(null),
  fit: z.enum(['cover', 'contain']).default('cover'),
  /** Which part of the picture stays when `cover` crops it. */
  focusX: unit.default(0.5),
  focusY: unit.default(0.5),
  /** Slow zoom from the first value to the second. */
  zoom: z.number().min(1).max(4).default(1),
  zoomTo: z.number().min(1).max(4).nullable().default(null),
  radius: z.number().min(0).max(960).default(0),
  borderColor: color.nullable().default(null),
  borderWidth: z.number().min(0).max(60).default(0),
  look: lookSchema.partial().nullable().default(null),
  /** Removes a flat background (green screen). */
  chromaKey: z.object({ color, similarity: z.number().min(0.01).max(1).default(0.18) }).nullable().default(null),
};

const playback = {
  /** Where in the media it starts, seconds. */
  from: z.number().min(0).max(360_000).default(0),
  speed: z.number().min(0.25).max(4).default(1),
  /** The media's own sound; 0 is silent. */
  volume: z.number().min(0).max(2).default(0),
};

export const imageLayerSchema = z.object({ ...layerBase, ...mediaBox, kind: z.literal('image') });
export const videoLayerSchema = z.object({ ...layerBase, ...mediaBox, ...playback, kind: z.literal('video') });
export type ImageLayer = z.infer<typeof imageLayerSchema>;
export type VideoLayer = z.infer<typeof videoLayerSchema>;

export const shapeLayerSchema = z.object({
  ...layerBase,
  kind: z.literal('shape'),
  shape: z.enum(['rect', 'ellipse', 'ring', 'arrow', 'line']),
  w: z.number().min(0.005).max(2).default(0.3),
  h: z.number().min(0.002).max(2).default(0.1),
  color: color.default('#E50914'),
  color2: color.nullable().default(null),
  /** Canvas pixels: corners of a rect, thickness of a ring, line or arrow. */
  radius: z.number().min(0).max(960).default(0),
  thickness: z.number().min(1).max(200).default(14),
});
export type ShapeLayer = z.infer<typeof shapeLayerSchema>;

export const svgLayerSchema = z.object({
  ...layerBase,
  kind: z.literal('svg'),
  svg: z.string().min(10).max(40_000),
  w: z.number().min(0.01).max(2).default(0.5),
});
export type SvgLayer = z.infer<typeof svgLayerSchema>;

export const layerSchema = z.discriminatedUnion('kind', [textLayerSchema, imageLayerSchema, videoLayerSchema, shapeLayerSchema, svgLayerSchema]);
export type Layer = z.infer<typeof layerSchema>;
export type MediaLayer = ImageLayer | VideoLayer;

/**
 * Footage that illustrates the talk. It fills the lower panel of the `react`
 * layout, or the whole frame on any other layout. Always under everything else.
 */
export const brollSchema = z.object({
  id,
  mediaId: id,
  start: start.default(0),
  end,
  ...playback,
  focusX: unit.default(0.5),
  focusY: unit.default(0.5),
  zoom: z.number().min(1).max(4).default(1),
  zoomTo: z.number().min(1).max(4).nullable().default(null),
  fade: z.number().min(0).max(2).default(0),
});
export type BrollSegment = z.infer<typeof brollSchema>;

export const EFFECTS = ['flash', 'shake', 'blur', 'bw', 'darken'] as const;
export const effectSchema = z.object({
  id,
  type: z.enum(EFFECTS),
  start,
  end: z.number().min(0).max(36_000),
  strength: unit.default(0.6),
  color: color.default('#FFFFFF'),
});
export type TimedEffect = z.infer<typeof effectSchema>;

export const soundSchema = z
  .object({
    id,
    /** A built-in effect, or an audio (or video) from the library. */
    sfx: z.enum(SFX_NAMES).nullable().default(null),
    mediaId: id.nullable().default(null),
    start: start.default(0),
    from: z.number().min(0).max(360_000).default(0),
    /** Null plays it to its end (or the clip's). */
    duration: z.number().min(0.02).max(36_000).nullable().default(null),
    volume: z.number().min(0).max(4).default(1),
    fadeIn: z.number().min(0).max(30).default(0),
    fadeOut: z.number().min(0).max(30).default(0),
    /** Dips while someone speaks. */
    duck: z.boolean().default(false),
    loop: z.boolean().default(false),
  })
  .refine((s) => Boolean(s.sfx) !== Boolean(s.mediaId), 'A sound needs either sfx or media_id.');
export type SoundClip = z.infer<typeof soundSchema>;

const range = z.object({ start, end: z.number().min(0).max(36_000) }).refine((r) => r.end > r.start, 'end must be after start.');

export const designSchema = z.object({
  layers: z.array(layerSchema).max(80).default([]),
  broll: z.array(brollSchema).max(80).default([]),
  /** The clip's own picture. */
  look: lookSchema.partial().nullable().default(null),
  brollLook: lookSchema.partial().nullable().default(null),
  effects: z.array(effectSchema).max(60).default([]),
  sounds: z.array(soundSchema).max(80).default([]),
  /** The clip's own sound: its level, and stretches silenced (a swear word). */
  voice: z.object({ volume: z.number().min(0).max(3).default(1), mutes: z.array(range).max(100).default([]) }).default({ volume: 1, mutes: [] }),
  speed: z.number().min(0.5).max(2).default(1),
  progress: z.object({ color: color.default('#E50914'), height: z.number().min(2).max(60).default(10), position: z.enum(['top', 'bottom']).default('bottom') }).nullable().default(null),
});
export type Design = z.infer<typeof designSchema>;

export const EMPTY_DESIGN: Design = designSchema.parse({});

/**
 * A stored design, safe to draw: one bad item (from an older version, or a
 * hand-made request) drops that item, never the whole design or the render.
 */
export function resolveDesign(raw: unknown): Design {
  if (!raw || typeof raw !== 'object') return EMPTY_DESIGN;
  const whole = designSchema.safeParse(raw);
  if (whole.success) return whole.data;
  const r = raw as Record<string, unknown>;
  const list = <T extends z.ZodTypeAny>(value: unknown, schema: T): Array<z.infer<T>> =>
    (Array.isArray(value) ? value : []).flatMap((v) => {
      const p = schema.safeParse(v);
      return p.success ? [p.data] : [];
    });
  const field = <K extends keyof Design>(key: K): Design[K] => {
    const p = designSchema.shape[key].safeParse(r[key]);
    return p.success ? (p.data as Design[K]) : EMPTY_DESIGN[key];
  };
  return {
    layers: list(r.layers, layerSchema),
    broll: list(r.broll, brollSchema),
    effects: list(r.effects, effectSchema),
    sounds: list(r.sounds, soundSchema),
    look: field('look'),
    brollLook: field('brollLook'),
    voice: field('voice'),
    speed: field('speed'),
    progress: field('progress'),
  };
}

/** Every library item the design uses. */
export function designMediaIds(design: Design): string[] {
  const ids = new Set<string>();
  for (const l of design.layers) if (l.kind === 'image' || l.kind === 'video') ids.add(l.mediaId);
  for (const b of design.broll) ids.add(b.mediaId);
  for (const s of design.sounds) if (s.mediaId) ids.add(s.mediaId);
  return [...ids];
}

/**
 * The design after the clip's edges move by `shift` seconds: things stay on
 * the moment they were put on. What covered the clip from its first frame
 * still does; what falls outside goes.
 */
export function shiftDesign(design: Design, shift: number, duration: number): Design {
  const move = <T extends { start: number; end?: number | null }>(items: T[]): T[] =>
    items.flatMap((item) => {
      const s = item.start < 0.05 ? 0 : Math.max(0, item.start - shift);
      const e = item.end == null ? null : item.end - shift;
      if (s >= duration - 0.05 || (e !== null && e <= 0.05)) return [];
      const next = { ...item, start: s, ...('end' in item ? { end: e === null ? null : Math.min(e, duration) } : {}) } as T & { from?: number; speed?: number };
      // Footage whose beginning was cut (or given back) shows the same second at the same moment.
      if (typeof next.from === 'number') next.from = Math.max(0, next.from + (s - item.start + shift) * (next.speed ?? 1));
      return [next];
    });
  return {
    ...design,
    layers: move(design.layers),
    broll: move(design.broll),
    effects: move(design.effects),
    sounds: design.sounds.flatMap((s) => {
      const at = s.start < 0.05 ? 0 : s.start - shift;
      return at < 0 || at >= duration ? [] : [{ ...s, start: at }];
    }),
    voice: { ...design.voice, mutes: move(design.voice.mutes) },
  };
}
