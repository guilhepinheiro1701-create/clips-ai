/**
 * Compile caption cues + style into an ASS subtitle file.
 *
 * ASS is what libass (and therefore ffmpeg's `subtitles`/`ass` filter) renders,
 * and it is the only format that supports the things short-form captions need:
 * per-word colour, karaoke timing, outlines, shadows and precise positioning.
 *
 * Colours in ASS are &HAABBGGRR — alpha first, then *reversed* RGB, where alpha
 * 00 is opaque. Getting this backwards is the classic ASS bug, so it goes
 * through one tested helper.
 */
import type { AspectRatio, CaptionCue, CaptionStyleConfig } from '@/types';
import { ASPECT_DIMENSIONS } from '@/types';
import { clamp } from '@/lib/utils';
import { WORD_MIN_SEC, applyTextCase, cueWords, wrapText } from './build';
import { boxPadding, fontEmRatio } from './presets';

/** #rrggbb (or #rgb) → &HAABBGGRR. `opacity` 1 = fully visible. */
export function toAssColor(hex: string, opacity = 1): string {
  let clean = (hex || '#ffffff').trim().replace(/^#/, '');
  if (clean.length === 3) clean = clean.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) clean = 'ffffff';

  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  // ASS alpha is inverted: 00 = opaque, FF = transparent.
  const alpha = Math.round((1 - clamp(opacity, 0, 1)) * 255)
    .toString(16)
    .padStart(2, '0');

  return `&H${alpha}${b}${g}${r}`.toUpperCase();
}

/** Seconds → `H:MM:SS.cc` (centisecond precision, as ASS requires). */
export function toAssTime(seconds: number): string {
  const t = Math.max(0, seconds);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const cs = Math.round((t - Math.floor(t)) * 100);
  // Rounding centiseconds can carry into the next second.
  const carry = cs === 100 ? 1 : 0;
  const finalCs = cs === 100 ? 0 : cs;
  const finalS = s + carry;
  if (finalS === 60) {
    return `${h + (m + 1 === 60 ? 1 : 0)}:${String((m + 1) % 60).padStart(2, '0')}:00.${String(finalCs).padStart(2, '0')}`;
  }
  return `${h}:${String(m).padStart(2, '0')}:${String(finalS).padStart(2, '0')}.${String(finalCs).padStart(2, '0')}`;
}

/** Escape the characters that would otherwise be ASS markup. */
export function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, '∖')
    .replace(/\{/g, '｛')
    .replace(/\}/g, '｝')
    .replace(/\r?\n/g, '\\N');
}

/** ASS numpad alignment: 2 = bottom-centre, 5 = middle-centre, 8 = top-centre. */
function alignmentFor(position: CaptionStyleConfig['position']): number {
  if (position === 'top') return 8;
  if (position === 'center') return 5;
  return 2;
}

export interface AssOptions {
  aspectRatio: AspectRatio;
  /** Overrides the aspect-derived output size, e.g. for a scaled preview. */
  width?: number;
  height?: number;
}

/**
 * Build the per-word override tags for one cue.
 * - `karaoke` uses \k timing so words light up as spoken.
 * - `word-by-word` shows one word at a time via per-word Dialogue lines.
 * - `active-word` lights `litIndex` only (one Dialogue per word, built by the caller).
 * - everything else emphasises the marked words with the highlight colour.
 */
function renderCueText(
  cue: CaptionCue,
  style: CaptionStyleConfig,
  primary: string,
  highlight: string,
  /** active-word: the word lit in this line; keywords are then marked by case only. */
  litIndex?: number,
): string {
  const emphasis = new Set(cue.emphasis ?? []);
  const words =
    litIndex !== undefined
      ? cueWords(cue).map((w) => w.w)
      : cue.words?.length
        ? cue.words.map((w) => w.w)
        : cue.text.split(/\s+/).filter(Boolean);

  if (style.animation === 'karaoke') {
    return karaokeText(cue, style, primary, highlight);
  }

  const styleWord = (word: string, i: number) => {
    const cased = applyTextCase(word, style.textCase);
    const keyword = emphasis.has(i);
    const text = escapeAssText(keyword && style.uppercaseKeywords ? cased.toUpperCase() : cased);
    const lit = litIndex !== undefined ? i === litIndex : keyword;
    return lit ? `{\\c${highlight}}${text}{\\c${primary}}` : text;
  };
  const styled = words.map(styleWord).join(' ');

  // Re-wrap onto the configured number of lines. Wrapping the *styled* string
  // would count override tags as characters, so wrap the plain text and then
  // map the breaks back on by word index.
  const lines = wrapText(words.map((w) => applyTextCase(w, style.textCase)).join(' '), style.maxCharsPerLine, style.maxLines);
  if (lines.length <= 1) return styled;

  const styledWords = words.map(styleWord);

  const out: string[] = [];
  let idx = 0;
  for (const line of lines) {
    const count = line.split(/\s+/).filter(Boolean).length;
    out.push(styledWords.slice(idx, idx + count).join(' '));
    idx += count;
  }
  if (idx < styledWords.length) out[out.length - 1] += ` ${styledWords.slice(idx).join(' ')}`;
  return out.join('\\N');
}

/**
 * Karaoke as libass draws it: each word switches from the base colour to the
 * highlight the instant it is spoken and stays lit, exactly like the preview
 * (build.ts activeWord).
 *
 * Three things the old version got wrong, each visible on export:
 *   - \\k durations run back to back from the line's start, so the pauses
 *     between words have to be counted too (an empty \\k syllable), or the
 *     highlight runs ahead of the voice more with every word;
 *   - libass draws a syllable in SecondaryColour *before* its time and
 *     PrimaryColour after, so the line sets \\1c to the highlight and \\2c to
 *     the base colour — otherwise unspoken words show as highlighted;
 *   - the line breaks are the preview's (wrapText), not libass's own.
 * Times are rounded once, on the absolute clock, so rounding never drifts.
 */
function karaokeText(cue: CaptionCue, style: CaptionStyleConfig, primary: string, highlight: string): string {
  const words = cueWords(cue);
  const emphasis = new Set(cue.emphasis ?? []);
  const cased = words.map((w) => applyTextCase(w.w, style.textCase));
  const lines = wrapText(cased.join(' '), style.maxCharsPerLine, style.maxLines);
  const breaks = new Set<number>();
  let count = 0;
  for (const line of lines.slice(0, -1)) {
    count += line.split(/\s+/).filter(Boolean).length;
    breaks.add(count);
  }

  const cs = (t: number) => Math.round(t * 100);
  let cursor = cs(cue.start);
  const parts: string[] = [`{\\1c${highlight}\\2c${primary}}`];
  words.forEach((w, i) => {
    const start = Math.max(cursor, cs(w.s));
    if (start > cursor) parts.push(`{\\k${start - cursor}}`);
    const end = Math.max(start + 1, cs(w.e));
    const token = escapeAssText(emphasis.has(i) && style.uppercaseKeywords ? cased[i].toUpperCase() : cased[i]);
    const sep = i === 0 ? '' : breaks.has(i) ? '\\N' : ' ';
    parts.push(`${sep}{\\k${end - start}}${token}`);
    cursor = end;
  });
  return parts.join('');
}

/** Entrance animation as ASS override tags. */
function animationTags(cue: CaptionCue, style: CaptionStyleConfig): string {
  const durMs = 160;
  switch (style.animation) {
    case 'fade':
      return `{\\fad(${durMs},80)}`;
    case 'pop': {
      // Scale from 80% to 100% over the first 160ms.
      const t = Math.round(durMs);
      return `{\\fad(80,60)\\fscx80\\fscy80\\t(0,${t},\\fscx100\\fscy100)}`;
    }
    case 'slide-up':
      return `{\\fad(${durMs},80)\\t(0,${durMs},\\frz0)}`;
    case 'none':
    default:
      return '';
  }
}

export function buildAssSubtitles(
  cues: CaptionCue[],
  style: CaptionStyleConfig,
  options: AssOptions,
): string {
  const dims = ASPECT_DIMENSIONS[options.aspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
  const width = options.width ?? dims.width;
  const height = options.height ?? dims.height;

  const primary = toAssColor(style.color, 1);
  const highlight = toAssColor(style.highlightColor, 1);
  // BorderStyle 3 draws an opaque box behind the text; 1 draws outline+shadow.
  // libass paints the box in the *outline* colour, padded by the outline
  // width — so in box mode those carry the background, and the text has no
  // stroke (the preview draws it the same way).
  const boxed = style.backgroundOpacity > 0;
  const borderStyle = boxed ? 3 : 1;
  const outline = boxed
    ? toAssColor(style.backgroundColor, style.backgroundOpacity)
    : toAssColor(style.strokeColor, style.strokeWidth > 0 ? 1 : 0);
  const outlineWidth = boxed ? boxPadding(style.fontSize) : Math.max(0, style.strokeWidth);
  const back = toAssColor(style.shadowColor, Math.min(0.85, style.shadowBlur / 12));
  // The CSS em the editor shows, as libass measures a font (see CAPTION_FONTS).
  const assFontSize = Math.round((style.fontSize / fontEmRatio(style.fontFamily || 'Inter')) * 10) / 10;
  // libass takes a real weight here (700, 800, 900), not just bold on/off.
  const weight = style.fontWeight && style.fontWeight !== 400 ? Math.round(style.fontWeight) : 0;
  const marginV = Math.round(clamp(style.marginY, 0, 0.9) * height);
  const marginH = Math.round(width * 0.06);

  const header = [
    '[Script Info]',
    'Title: ClipForge captions',
    'ScriptType: v4.00+',
    // Our own line breaks (\N) set the intended layout; this decides what
    // happens to a line still too wide for the frame. 1 = wrap at the end of
    // the line, as the browser does — 0 ("smart") rebalances the lines and the
    // export stops matching the preview; 2 clips the overflow instead,
    // cutting a word off the end of a caption.
    'WrapStyle: 1',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    [
      'Style: Default',
      style.fontFamily || 'Inter',
      assFontSize,
      primary,
      highlight,
      outline,
      back,
      weight,
      0, 0, 0,
      100, 100,
      Math.round(style.letterSpacing),
      0,
      borderStyle,
      outlineWidth.toFixed(1),
      Math.max(0, style.shadowOffset).toFixed(1),
      alignmentFor(style.position),
      marginH, marginH, marginV,
      1,
    ].join(','),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const events: string[] = [];

  for (const cue of cues) {
    if (cue.end <= cue.start) continue;

    if (style.animation === 'word-by-word') {
      // One Dialogue line per word: the classic "one word at a time" look.
      const emphasis = new Set(cue.emphasis ?? []);
      const timed = cueWords(cue);
      timed.forEach((w, i) => {
        // Never on screen with the next word: two lines at once would stack.
        const next = timed[i + 1];
        const end = Math.max(w.s + 0.04, Math.min(Math.max(w.e, w.s + WORD_MIN_SEC), next ? next.s : Infinity));
        const cased = applyTextCase(w.w, style.textCase);
        const isKey = emphasis.has(i);
        const text = escapeAssText(isKey && style.uppercaseKeywords ? cased.toUpperCase() : cased);
        const colorTag = isKey ? `{\\c${highlight}}` : '';
        events.push(
          `Dialogue: 0,${toAssTime(w.s)},${toAssTime(end)},Default,,0,0,0,,{\\fad(60,40)}${colorTag}${text}`,
        );
      });
      continue;
    }

    if (style.animation === 'active-word') {
      // The line stays put: one Dialogue per word, each with only that word
      // lit, back to back so the text never blinks. The entrance pop plays on
      // the first only; a pop per word would make the line jitter.
      const timed = cueWords(cue);
      timed.forEach((w, i) => {
        const from = i === 0 ? cue.start : Math.max(cue.start, w.s);
        const next = timed[i + 1];
        const to = next ? Math.min(cue.end, Math.max(next.s, from + 0.01)) : cue.end;
        if (to <= from) return;
        // Pop in, no fade out: the next word's line replaces this one in place.
        const tags = i === 0 ? '{\\fad(80,0)\\fscx80\\fscy80\\t(0,160,\\fscx100\\fscy100)}' : '';
        events.push(
          `Dialogue: 0,${toAssTime(from)},${toAssTime(to)},Default,,0,0,0,,${tags}${renderCueText(cue, style, primary, highlight, i)}`,
        );
      });
      continue;
    }

    const body = renderCueText(cue, style, primary, highlight);
    if (!body.trim()) continue;
    events.push(
      `Dialogue: 0,${toAssTime(cue.start)},${toAssTime(cue.end)},Default,,0,0,0,,${animationTags(cue, style)}${body}`,
    );
  }

  return `${header.join('\n')}\n${events.join('\n')}\n`;
}

/** SRT export, for users who want to upload captions separately. */
export function buildSrt(cues: CaptionCue[], style?: Pick<CaptionStyleConfig, 'textCase'>): string {
  const time = (s: number) => {
    const t = Math.max(0, s);
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const sec = Math.floor(t % 60);
    const ms = Math.round((t - Math.floor(t)) * 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
  };

  return cues
    .filter((c) => c.end > c.start && c.text.trim())
    .map((cue, i) => {
      const text = style ? applyTextCase(cue.text, style.textCase) : cue.text;
      return `${i + 1}\n${time(cue.start)} --> ${time(cue.end)}\n${text}\n`;
    })
    .join('\n');
}

/** WebVTT export — what the browser <track> element wants. */
export function buildVtt(cues: CaptionCue[]): string {
  const time = (s: number) => {
    const t = Math.max(0, s);
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const sec = t % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${sec.toFixed(3).padStart(6, '0')}`;
  };
  const body = cues
    .filter((c) => c.end > c.start && c.text.trim())
    .map((cue) => `${time(cue.start)} --> ${time(cue.end)}\n${cue.text}`)
    .join('\n\n');
  return `WEBVTT\n\n${body}\n`;
}
