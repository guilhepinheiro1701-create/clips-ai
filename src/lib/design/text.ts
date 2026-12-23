/**
 * Styled text (titles, tags, notes) drawn as one SVG, for the editor preview
 * and the export alike.
 *
 * The browser shows the SVG as it is; the export turns the same SVG into a
 * PNG and lays it over the video (src/video/layer-art.ts). Lines, boxes and
 * sizes come from the fonts' own advance widths (font-metrics.json, made by
 * scripts/make-font-metrics.mjs), never from a DOM measurement, so both sides
 * agree to the pixel.
 *
 * Text marked *like this* is painted in the style's highlight.
 */
import { clamp, round } from '@/lib/utils';
import metrics from './font-metrics.json';

export const TEXT_FONTS = ['Inter', 'Montserrat', 'Poppins', 'Anton', 'Bebas Neue', 'Archivo Black', 'Luckiest Guy', 'Permanent Marker'] as const;
export type TextFont = (typeof TEXT_FONTS)[number];

export interface TextShadow {
  color: string;
  opacity: number;
  /** All in canvas pixels. */
  blur: number;
  dx: number;
  dy: number;
}

export interface TextBox {
  color: string;
  /** A second colour makes a left-to-right gradient. */
  color2?: string | null;
  opacity: number;
  /** One box per line (a news tag), or one behind the whole block (a card). */
  mode: 'line' | 'block';
  /** Padding, corner radius: multiples of the font size. */
  padX: number;
  padY: number;
  radius: number;
  borderColor?: string | null;
  /** Canvas pixels. */
  borderWidth?: number;
}

export interface TextStyle {
  font: TextFont;
  weight: number;
  /** Canvas pixels (a 9:16 canvas is 1080 x 1920). */
  size: number;
  color: string;
  uppercase: boolean;
  align: 'left' | 'center' | 'right';
  /** Line pitch as a multiple of the size. Lines with a box each touch by themselves. */
  lineHeight: number;
  /** Canvas pixels. */
  letterSpacing: number;
  /** Degrees; leans the whole block forward. */
  skew: number;
  highlightColor: string;
  /** Paints a pill behind highlighted words. */
  highlightBox?: string | null;
  strokeColor: string;
  /** Canvas pixels, outside the letters. */
  strokeWidth: number;
  shadow: TextShadow | null;
  box: TextBox | null;
}

const SOFT_SHADOW: TextShadow = { color: '#000000', opacity: 0.55, blur: 10, dx: 0, dy: 4 };

const BASE_STYLE: TextStyle = {
  font: 'Montserrat',
  weight: 900,
  size: 64,
  color: '#FFFFFF',
  uppercase: true,
  align: 'center',
  lineHeight: 1.12,
  letterSpacing: 0,
  skew: 0,
  highlightColor: '#FFE11A',
  highlightBox: null,
  strokeColor: '#000000',
  strokeWidth: 0,
  shadow: SOFT_SHADOW,
  box: null,
};

export interface TextPreset {
  key: string;
  name: string;
  description: string;
  style: TextStyle;
}

const preset = (key: string, name: string, description: string, style: Partial<TextStyle>): TextPreset => ({
  key,
  name,
  description,
  style: { ...BASE_STYLE, ...style },
});

export const TEXT_PRESETS: TextPreset[] = [
  preset('placa', 'Placa', 'White capitals on tight red tags, one per line. Made for the seam between two panels.', {
    size: 54,
    strokeWidth: 3,
    highlightColor: '#FFE11A',
    shadow: { color: '#000000', opacity: 0.45, blur: 12, dx: 0, dy: 5 },
    box: { color: '#E50914', color2: '#B00610', opacity: 1, mode: 'line', padX: 0.32, padY: 0.24, radius: 0.12 },
  }),
  preset('destaque', 'Destaque', 'Big white capitals, the key words on a red pill.', {
    size: 78,
    lineHeight: 1.24,
    strokeWidth: 7,
    highlightColor: '#FFFFFF',
    highlightBox: '#E50914',
    shadow: { color: '#000000', opacity: 0.6, blur: 16, dx: 0, dy: 6 },
  }),
  preset('impacto', 'Impacto', 'Tall condensed capitals with a thick outline, key words in yellow.', {
    font: 'Anton',
    weight: 400,
    size: 104,
    lineHeight: 1.16,
    letterSpacing: 1,
    strokeWidth: 9,
    shadow: { color: '#000000', opacity: 0.55, blur: 14, dx: 0, dy: 8 },
  }),
  preset('cartao', 'Cartão', 'Black on a white rounded card, clean, like a native Reels title.', {
    font: 'Poppins',
    weight: 700,
    size: 56,
    uppercase: false,
    color: '#0B0B0F',
    lineHeight: 1.22,
    highlightColor: '#E50914',
    shadow: { color: '#000000', opacity: 0.35, blur: 22, dx: 0, dy: 8 },
    box: { color: '#FFFFFF', opacity: 1, mode: 'block', padX: 0.55, padY: 0.42, radius: 0.42 },
  }),
  preset('vidro', 'Vidro', 'White on a dark translucent card, key words in yellow.', {
    size: 56,
    uppercase: false,
    weight: 800,
    lineHeight: 1.24,
    shadow: { color: '#000000', opacity: 0.4, blur: 20, dx: 0, dy: 6 },
    box: { color: '#0B0B12', opacity: 0.8, mode: 'block', padX: 0.55, padY: 0.45, radius: 0.4, borderColor: '#FFFFFF', borderWidth: 2 },
  }),
  preset('faixa', 'Faixa', 'Leaning black capitals on yellow tags, sports broadcast look.', {
    font: 'Archivo Black',
    weight: 400,
    size: 54,
    color: '#0B0B0F',
    skew: 8,
    highlightColor: '#C1121F',
    shadow: { color: '#000000', opacity: 0.5, blur: 12, dx: 0, dy: 6 },
    box: { color: '#FFE11A', color2: '#FFB800', opacity: 1, mode: 'line', padX: 0.4, padY: 0.26, radius: 0.04 },
  }),
  preset('meme', 'Meme', 'Chunky cartoon letters with a heavy outline, for jokes and reactions.', {
    font: 'Luckiest Guy',
    weight: 400,
    size: 84,
    color: '#FFFFFF',
    lineHeight: 1.12,
    strokeWidth: 11,
    highlightColor: '#FF2D2D',
    shadow: { color: '#000000', opacity: 0.6, blur: 4, dx: 4, dy: 8 },
  }),
  preset('marcador', 'Marcador', 'Handwritten marker, for notes and arrows.', {
    font: 'Permanent Marker',
    weight: 400,
    size: 66,
    uppercase: false,
    strokeWidth: 5,
  }),
  preset('simples', 'Simples', 'Plain bold white with a soft shadow, for credits and small notes.', {
    font: 'Inter',
    weight: 700,
    size: 40,
    uppercase: false,
    lineHeight: 1.25,
  }),
];

export const TEXT_PRESET_KEYS = TEXT_PRESETS.map((p) => p.key) as [string, ...string[]];

export type TextStylePatch = Partial<Omit<TextStyle, 'box' | 'shadow'>> & {
  box?: Partial<TextBox> | null;
  shadow?: Partial<TextShadow> | null;
};

const DEFAULT_BOX: TextBox = { color: '#000000', opacity: 1, mode: 'line', padX: 0.35, padY: 0.25, radius: 0.15 };

/** A preset with changes on top; unknown presets fall back to the first. */
export function resolveTextStyle(presetKey: string | null | undefined, patch?: TextStylePatch | null): TextStyle {
  const base = (TEXT_PRESETS.find((p) => p.key === presetKey) ?? TEXT_PRESETS[0]!).style;
  const { box, shadow, ...flat } = patch ?? {};
  const out: TextStyle = { ...base };
  for (const [k, v] of Object.entries(flat)) if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v;
  if (box !== undefined) out.box = box === null ? null : { ...(base.box ?? DEFAULT_BOX), ...box };
  if (shadow !== undefined) out.shadow = shadow === null ? null : { ...(base.shadow ?? SOFT_SHADOW), ...shadow };
  return out;
}

// --- Measuring --------------------------------------------------------------

interface FontMetrics {
  family: string;
  weight: number;
  file: string;
  cap: number;
  widths: number[];
}

const FONTS = metrics.fonts as FontMetrics[];
const CHAR_INDEX = new Map([...metrics.chars].map((c, i) => [c, i]));

/** The bundled face closest to a weight. */
export function fontFace(font: string, weight: number): FontMetrics {
  const faces = FONTS.filter((f) => f.family === font);
  const pool = faces.length ? faces : FONTS.filter((f) => f.family === 'Inter');
  return pool.reduce((best, f) => (Math.abs(f.weight - weight) < Math.abs(best.weight - weight) ? f : best));
}

/** The width of `text` in canvas pixels. Letters the font lacks (emoji) count as one em. */
export function measureText(text: string, style: Pick<TextStyle, 'font' | 'weight' | 'size' | 'letterSpacing'>): number {
  const face = fontFace(style.font, style.weight);
  let units = 0;
  let count = 0;
  for (const ch of text) {
    if (ch === '\ufe0f' || ch === '\u200d') continue;
    const i = CHAR_INDEX.get(ch);
    units += i === undefined ? 1200 : face.widths[i] || 600;
    count++;
  }
  return (units / 1000) * style.size + count * style.letterSpacing;
}

export interface TextWord {
  text: string;
  mark: boolean;
}

/** Words of one typed line, with *marked* ones flagged. */
export function parseMarked(line: string): TextWord[] {
  const out: TextWord[] = [];
  let mark = false;
  for (const raw of line.trim().split(/\s+/)) {
    if (!raw) continue;
    let word = raw;
    const opens = /^[^\p{L}\p{N}*]*\*/u.test(word) && !mark;
    if (opens) {
      word = word.replace('*', '');
      mark = true;
    }
    const closes = mark && word.includes('*');
    if (closes) word = word.replace('*', '');
    if (word) out.push({ text: word, mark });
    if (closes) mark = false;
  }
  // An asterisk that never closes is a stray one, not a highlight to the end.
  return mark ? out.map((w) => ({ ...w, mark: false })) : out;
}

export const stripMarks = (text: string) => text.replace(/\*/g, '');

export interface TextLayout {
  size: number;
  lines: Array<{ words: TextWord[]; width: number }>;
}

/**
 * Break text into balanced lines at most `maxWidth` wide, shrinking the type
 * when it needs more than `maxLines` or a word does not fit. Breaks typed by
 * the author are kept.
 */
export function layoutText(text: string, style: TextStyle, maxWidth: number, maxLines = 4): TextLayout {
  const typed = text
    .split(/\r?\n/)
    .map((l) => parseMarked(style.uppercase ? l.toLocaleUpperCase('pt-BR') : l))
    .filter((l) => l.length);
  if (!typed.length) return { size: style.size, lines: [] };

  const wrap = (words: TextWord[], size: number, width: number) => {
    const s = { ...style, size };
    const space = measureText(' ', s);
    const lines: Array<{ words: TextWord[]; width: number }> = [];
    let line: TextWord[] = [];
    let w = 0;
    for (const word of words) {
      const ww = measureText(word.text, s);
      if (line.length && w + space + ww > width) {
        lines.push({ words: line, width: w });
        line = [word];
        w = ww;
      } else {
        w = line.length ? w + space + ww : ww;
        line.push(word);
      }
    }
    if (line.length) lines.push({ words: line, width: w });
    return lines;
  };

  let size = style.size;
  for (;;) {
    const limit = Math.max(maxLines, typed.length);
    const blocks = typed.map((words) => {
      const lines = wrap(words, size, maxWidth);
      if (lines.length < 2) return lines;
      // Balance: the narrowest width that still takes the same number of lines.
      let lo = maxWidth / lines.length / 1.5;
      let hi = maxWidth;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        const t = wrap(words, size, mid);
        if (t.length === lines.length && t.every((l) => l.width <= mid + 0.01)) hi = mid;
        else lo = mid;
      }
      const balanced = wrap(words, size, hi);
      return balanced.length === lines.length ? balanced : lines;
    });
    const lines = blocks.flat();
    if ((lines.length <= limit && lines.every((l) => l.width <= maxWidth + 0.5)) || size <= 12) return { size, lines };
    size = Math.max(12, Math.floor(size * 0.94));
  }
}

// --- Drawing ----------------------------------------------------------------

export const escapeXml = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface Art {
  svg: string;
  /** Canvas pixels; the art is placed by its centre. */
  width: number;
  height: number;
}

/**
 * The text as an SVG just big enough to hold it. `id` keeps gradients and
 * filters of several texts on one page apart.
 */
export function textArt(text: string, style: TextStyle, options: { maxWidth: number; maxLines?: number; id?: string }): Art | null {
  const box = style.box;
  const probe = box ? style.size * box.padX * 2 : 0;
  const { size, lines } = layoutText(text, style, Math.max(60, options.maxWidth - probe), options.maxLines ?? 4);
  if (!lines.length) return null;

  const s = { ...style, size };
  const scale = size / style.size;
  const face = fontFace(style.font, style.weight);
  const cap = (face.cap / 1000) * size;
  const stroke = Math.max(0, style.strokeWidth) * scale;
  const padX = box ? box.padX * size : 0;
  const padY = box ? box.padY * size : 0;
  const border = box?.borderColor ? (box.borderWidth ?? 0) : 0;
  // Tags touch: their pitch is their own height. Accents above capitals
  // (Ã, É) need the room the padding gives them.
  const lineBox = box?.mode === 'line' ? cap + padY * 2 : 0;
  const pitch = lineBox || size * style.lineHeight;

  const textWidth = Math.max(...lines.map((l) => l.width));
  const blockW = textWidth + padX * 2;
  const blockH = lineBox ? lineBox * lines.length : cap + pitch * (lines.length - 1) + padY * 2;

  const shadow = style.shadow;
  const reach = shadow ? shadow.blur * 1.6 + Math.max(Math.abs(shadow.dx), Math.abs(shadow.dy)) : 0;
  const pill = style.highlightBox ? size * 0.2 : 0;
  // Accents and descenders stick out of the capitals' height.
  const vertical = Math.max(box ? 0 : size * 0.32, pill);
  const lean = Math.abs(Math.tan((style.skew * Math.PI) / 180)) * blockH;
  const mx = Math.ceil(Math.max(reach, stroke, border) + pill + lean / 2 + 2);
  const my = Math.ceil(Math.max(reach, stroke, border) + vertical + 2);
  const width = Math.ceil((blockW + mx * 2) / 2) * 2;
  const height = Math.ceil((blockH + my * 2) / 2) * 2;
  const cx = width / 2;
  const top = (height - blockH) / 2;

  const n = (v: number) => String(round(v, 2));
  const id = (options.id ?? 't').replace(/[^\w-]/g, '');
  const defs: string[] = [];
  if (box?.color2) {
    defs.push(
      `<linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${escapeXml(box.color)}"/><stop offset="1" stop-color="${escapeXml(box.color2)}"/></linearGradient>`,
    );
  }
  if (shadow) {
    defs.push(
      `<filter id="${id}s" x="0" y="0" width="${width}" height="${height}" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="${n(shadow.blur / 2)}"/></filter>`,
    );
  }

  const xFor = (w: number) => (style.align === 'left' ? cx - textWidth / 2 : style.align === 'right' ? cx + textWidth / 2 - w : cx - w / 2);
  const baseline = (row: number) => (lineBox ? top + lineBox * row + padY + cap : top + padY + cap + pitch * row);

  // --- Boxes
  const rects: string[] = [];
  if (box) {
    const fill = box.color2 ? `url(#${id}g)` : escapeXml(box.color);
    const edge = border ? ` stroke="${escapeXml(box.borderColor!)}" stroke-width="${n(border)}"` : '';
    const rect = (x: number, y: number, w: number, h: number) =>
      `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(Math.min(box.radius * size, h / 2))}" fill="${fill}" fill-opacity="${n(clamp(box.opacity, 0, 1))}"${edge}/>`;
    if (lineBox) {
      // Half a pixel over the next one, so no hairline shows between tags.
      lines.forEach((l, i) => rects.push(rect(xFor(l.width) - padX, top + lineBox * i - (i ? 0.5 : 0), l.width + padX * 2, lineBox + (i ? 0.5 : 0))));
    } else {
      rects.push(rect(cx - blockW / 2, top, blockW, blockH));
    }
  }

  // --- Words. Neighbours of the same kind are one run, so the font kerns them.
  const space = measureText(' ', s);
  const runs: Array<{ x: number; y: number; w: number; text: string; mark: boolean }> = [];
  lines.forEach((line, row) => {
    let x = xFor(line.width);
    let i = 0;
    while (i < line.words.length) {
      const mark = line.words[i]!.mark;
      let j = i;
      while (j + 1 < line.words.length && line.words[j + 1]!.mark === mark) j++;
      const run = line.words.slice(i, j + 1).map((w) => w.text).join(' ');
      const w = measureText(run, s);
      runs.push({ x, y: baseline(row), w, text: run, mark });
      x += w + space;
      i = j + 1;
    }
  });

  const pills = style.highlightBox
    ? runs
        .filter((r) => r.mark)
        .map(
          (r) =>
            `<rect x="${n(r.x - pill)}" y="${n(r.y - cap - pill)}" width="${n(r.w + pill * 2)}" height="${n(cap + pill * 2)}" rx="${n(size * 0.14)}" fill="${escapeXml(style.highlightBox!)}"/>`,
        )
    : [];

  const font = `font-family="${style.font}" font-weight="${face.weight}" font-size="${n(size)}"${s.letterSpacing ? ` letter-spacing="${n(s.letterSpacing)}"` : ''}`;
  // Anchored at the run's middle: what kerning takes off is taken from both ends.
  const words = (attrs: (r: (typeof runs)[number]) => string) =>
    runs.map((r) => `<text x="${n(r.x + r.w / 2)}" y="${n(r.y)}" text-anchor="middle" ${attrs(r)}>${escapeXml(r.text)}</text>`).join('');
  const outline = (color: string) => `stroke="${escapeXml(color)}" stroke-width="${n(stroke * 2)}" stroke-linejoin="round" fill="${escapeXml(color)}"`;

  const parts: string[] = [];
  if (shadow) {
    const solid = escapeXml(shadow.color);
    const caster = box
      ? rects.map((r) => r.replace(/fill="[^"]*"/, `fill="${solid}"`).replace(/ stroke="[^"]*"/, '')).join('')
      : words(() => (stroke ? outline(shadow.color) : `fill="${solid}"`));
    parts.push(`<g filter="url(#${id}s)" opacity="${n(clamp(shadow.opacity, 0, 1))}" transform="translate(${n(shadow.dx)} ${n(shadow.dy)})">${caster}</g>`);
  }
  parts.push(...rects);
  if (stroke) parts.push(words(() => outline(style.strokeColor)));
  parts.push(...pills);
  parts.push(words((r) => `fill="${escapeXml(r.mark ? style.highlightColor : style.color)}"`));

  const lean2 = style.skew ? ` transform="translate(${n(cx)} ${n(height / 2)}) skewX(${n(-style.skew)}) translate(${n(-cx)} ${n(-height / 2)})"` : '';
  return {
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      (defs.length ? `<defs>${defs.join('')}</defs>` : '') +
      `<g ${font}${lean2}>${parts.join('')}</g></svg>`,
    width,
    height,
  };
}
