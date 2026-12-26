/**
 * Text overlays drawn the same in the editor and in the export.
 *
 * The export's drawtext and the browser used to disagree on three things: the
 * font (ffmpeg's fontconfig default against the page's), where (x, y) is
 * (drawtext put the left edge at (w - text_w)·x, the browser the centre at x),
 * and line breaks (the browser wrapped, drawtext never did). Both now use the
 * bundled Inter at the overlay's weight, (x, y) is the centre of the block, and
 * the lines are the ones in the text — the same rules here for both sides.
 */
import { measureText } from '@/lib/design/text';
import { ASPECT_DIMENSIONS, type AspectRatio, type TextOverlay } from '@/types';

/** Distance from one line to the next, as a multiple of the font size. */
export const OVERLAY_LINE_PITCH = 1.5;

/** Inter's ascent + descent (0.96875 + 0.2421875 em): the height of a line of text. */
export const OVERLAY_FONT_BOX = 1.2109;

/**
 * Each line sits centred in its pitch; its box is the font's height plus this
 * padding, so boxes of neighbouring lines leave a hairline between them
 * instead of one covering the other's descenders.
 */
export function overlayPadding(fontSize: number): { v: number; h: number } {
  return { v: Math.round(fontSize * 0.12), h: Math.round(fontSize * 0.25) };
}

/** Where line `row` of `lines` puts the top of its font box, relative to the block's centre (canvas px). */
export function overlayLineTop(fontSize: number, lines: number, row: number): number {
  const pitch = fontSize * OVERLAY_LINE_PITCH;
  return -(lines * pitch) / 2 + row * pitch + (pitch - fontSize * OVERLAY_FONT_BOX) / 2;
}

/** The bundled Inter file for a CSS weight. */
export function overlayFontFile(weight: number): string {
  if (weight <= 450) return 'Inter-Regular.ttf';
  if (weight <= 550) return 'Inter-Medium.ttf';
  if (weight <= 650) return 'Inter-SemiBold.ttf';
  if (weight <= 750) return 'Inter-Bold.ttf';
  if (weight <= 850) return 'Inter-ExtraBold.ttf';
  return 'Inter-Black.ttf';
}

export function overlayLines(overlay: Pick<TextOverlay, 'text'>): string[] {
  return overlay.text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** The widest a line may be, box included, as a share of the frame. */
const OVERLAY_MAX_WIDTH = 0.94;

/**
 * The size an overlay is drawn at: the one it asks for, or the largest at
 * which its longest line still fits the frame. The lines are the user's, so a
 * long one gets smaller letters instead of losing its ends.
 */
export function overlayFontSize(overlay: Pick<TextOverlay, 'text' | 'fontSize' | 'fontWeight' | 'backgroundColor'>, canvasWidth: number): number {
  const boxed = overlay.backgroundColor && overlay.backgroundColor !== 'transparent';
  // Widths grow in step with the size, so one measurement at 100 px settles it.
  const at100 = Math.max(
    0,
    ...overlayLines(overlay).map((line) => measureText(line, { font: 'Inter', weight: overlay.fontWeight, size: 100, letterSpacing: 0 })),
  ) + (boxed ? overlayPadding(100).h * 2 : 0);
  if (!at100) return overlay.fontSize;
  return Math.min(overlay.fontSize, Math.floor((canvasWidth * OVERLAY_MAX_WIDTH * 100) / at100));
}

/**
 * Break text into lines of at most `maxChars`, on spaces, balanced so the
 * last line is not a lone word. For text written by the pipeline (the
 * headline); text the user typed keeps the breaks they typed.
 */
export function wrapOverlayText(text: string, maxChars: number, maxLines = 3): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return '';
  const total = words.join(' ').length;
  // Aim for equal lines rather than full ones; add a line when balancing
  // would push the last one past the width.
  let best: string[] = [];
  for (let lines = Math.min(maxLines, Math.max(1, Math.ceil(total / maxChars))); lines <= maxLines; lines++) {
    const target = Math.ceil(total / lines);
    const out: string[] = [];
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (line && next.length > target && out.length < lines - 1) {
        out.push(line);
        line = w;
      } else {
        line = next;
      }
    }
    if (line) out.push(line);
    best = out;
    if (Math.max(...out.map((l) => l.length)) <= maxChars) break;
  }
  return best.join('\n');
}

/**
 * The headline: the clip's title on screen for its first 7 seconds, as a
 * bold yellow bar in capitals — the look the leading clippers use, long
 * enough to read and set up the clip, then out of the way. A plain overlay, so
 * the editor can move, restyle, retime or delete it like any other.
 */
export function headlineOverlay(text: string, aspectRatio: AspectRatio, clipDurationSec: number): TextOverlay | null {
  const clean = text.replace(/\s+/g, ' ').trim().toLocaleUpperCase('pt-BR');
  if (!clean || clipDurationSec < 3) return null;
  const canvas = ASPECT_DIMENSIONS[aspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
  const fontSize = Math.round(Math.min(canvas.width, canvas.height) * 0.078);
  // ~0.6 em per capital for Inter Black; 90% of the width.
  const maxChars = Math.max(10, Math.floor((canvas.width * 0.9) / (fontSize * 0.6)));
  return {
    id: 'headline',
    text: wrapOverlayText(clean, maxChars, 4),
    start: 0,
    end: Math.min(7, Math.round(clipDurationSec * 100) / 100),
    x: 0.5,
    y: 0.15,
    fontSize,
    color: '#0A0A0A',
    backgroundColor: '#FFD400',
    fontWeight: 900,
  };
}
