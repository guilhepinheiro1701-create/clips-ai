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
import { applyTextCase, wrapText } from './build';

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
 * - everything else emphasises the marked words with the highlight colour.
 */
function renderCueText(cue: CaptionCue, style: CaptionStyleConfig, primary: string, highlight: string): string {
  const emphasis = new Set(cue.emphasis ?? []);
  const words = cue.words?.length ? cue.words.map((w) => w.w) : cue.text.split(/\s+/).filter(Boolean);

  if (style.animation === 'karaoke' && cue.words?.length) {
    // \k takes centiseconds of highlight duration for each word.
    return cue.words
      .map((w, i) => {
        const durCs = Math.max(1, Math.round((w.e - w.s) * 100));
        const token = escapeAssText(applyTextCase(w.w, style.textCase));
        const emphasised = emphasis.has(i) && style.uppercaseKeywords ? token.toUpperCase() : token;
        return `{\\kf${durCs}}${emphasised}`;
      })
      .join(' ');
  }

  const styled = words
    .map((word, i) => {
      const cased = applyTextCase(word, style.textCase);
      if (!emphasis.has(i)) return escapeAssText(cased);
      const text = escapeAssText(style.uppercaseKeywords ? cased.toUpperCase() : cased);
      return `{\\c${highlight}}${text}{\\c${primary}}`;
    })
    .join(' ');

  // Re-wrap onto the configured number of lines. Wrapping the *styled* string
  // would count override tags as characters, so wrap the plain text and then
  // map the breaks back on by word index.
  const lines = wrapText(words.map((w) => applyTextCase(w, style.textCase)).join(' '), style.maxCharsPerLine, style.maxLines);
  if (lines.length <= 1) return styled;

  const styledWords = words.map((word, i) => {
    const cased = applyTextCase(word, style.textCase);
    if (!emphasis.has(i)) return escapeAssText(cased);
    const text = escapeAssText(style.uppercaseKeywords ? cased.toUpperCase() : cased);
    return `{\\c${highlight}}${text}{\\c${primary}}`;
  });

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
  const outline = toAssColor(style.strokeColor, style.strokeWidth > 0 ? 1 : 0);
  const back = toAssColor(
    style.backgroundOpacity > 0 ? style.backgroundColor : style.shadowColor,
    style.backgroundOpacity > 0 ? style.backgroundOpacity : Math.min(0.85, style.shadowBlur / 12),
  );

  // BorderStyle 3 draws an opaque box behind the text; 1 draws outline+shadow.
  const borderStyle = style.backgroundOpacity > 0 ? 3 : 1;
  const marginV = Math.round(clamp(style.marginY, 0, 0.9) * height);
  const marginH = Math.round(width * 0.06);

  const header = [
    '[Script Info]',
    'Title: ClipForge captions',
    'ScriptType: v4.00+',
    // WrapStyle 0 = smart wrapping. Our own line breaks (\N) still control the
    // intended layout; this only decides what happens to a line that is still
    // too wide for the frame. Style 2 would disable wrapping entirely and clip
    // the overflow instead, silently cutting a word off the end of a caption.
    'WrapStyle: 0',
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
      Math.round(style.fontSize),
      primary,
      highlight,
      outline,
      back,
      style.fontWeight >= 600 ? -1 : 0,
      0, 0, 0,
      100, 100,
      Math.round(style.letterSpacing),
      0,
      borderStyle,
      Math.max(0, style.strokeWidth).toFixed(1),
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

    if (style.animation === 'word-by-word' && cue.words?.length) {
      // One Dialogue line per word: the classic "one word at a time" look.
      const emphasis = new Set(cue.emphasis ?? []);
      cue.words.forEach((w, i) => {
        const end = Math.max(w.e, w.s + 0.12);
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
