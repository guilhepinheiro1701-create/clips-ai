/**
 * Turning transcript segments into caption cues.
 *
 * Two things make captions feel professional rather than mechanical:
 *   1. lines break on word boundaries within a character budget, and
 *   2. cue timings come from word timings, so short bursty cues stay in sync.
 *
 * Both are handled here and shared by the preview and the renderer.
 */
import type { CaptionCue, CaptionStyleConfig, TranscriptSegmentData, TranscriptWord } from '@/types';
import { round } from '@/lib/utils';
import { contentWords } from '@/ai/linguistics';

/** Greedy wrap on word boundaries; a single over-long word gets its own line. */
export function wrapText(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const limit = Math.max(6, maxCharsPerLine);

  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
      continue;
    }
    if (current.length + 1 + word.length <= limit) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  if (maxLines > 0 && lines.length > maxLines) {
    // Rebalance rather than truncate: widen the budget until it fits.
    const needed = Math.ceil(text.length / maxLines);
    if (needed > limit) return wrapText(text, needed + 2, 0).slice(0, maxLines);
    return lines.slice(0, maxLines);
  }
  return lines;
}

/**
 * Split a segment into cues small enough to read.
 * `wordsPerCue > 0` forces fixed-size bursts (the "viral" look); otherwise a
 * cue holds as much as `maxLines × maxCharsPerLine` allows.
 */
export function segmentToCues(
  segment: Pick<TranscriptSegmentData, 'start' | 'end' | 'text' | 'words'>,
  style: Pick<CaptionStyleConfig, 'maxCharsPerLine' | 'maxLines' | 'wordsPerCue'>,
): CaptionCue[] {
  const text = segment.text.trim();
  if (!text) return [];

  const words = segment.words?.length ? segment.words : null;
  const budget = Math.max(8, style.maxCharsPerLine * Math.max(1, style.maxLines));

  // Without word timings we can only split proportionally by character count.
  if (!words) {
    const chunks = chunkByBudget(text.split(/\s+/).filter(Boolean), budget, style.wordsPerCue);
    const span = Math.max(0.2, segment.end - segment.start);
    const totalChars = chunks.reduce((s, c) => s + c.join(' ').length, 0) || 1;
    const cues: CaptionCue[] = [];
    let cursor = segment.start;
    for (const chunk of chunks) {
      const share = (chunk.join(' ').length / totalChars) * span;
      const end = Math.min(segment.end, cursor + share);
      cues.push({ start: round(cursor, 3), end: round(end, 3), text: chunk.join(' ') });
      cursor = end;
    }
    if (cues.length) cues[cues.length - 1].end = round(segment.end, 3);
    return cues;
  }

  const chunks = chunkByBudget(words, budget, style.wordsPerCue, (w) => w.w);
  return chunks.map<CaptionCue>((chunk) => {
    const first = chunk[0] as TranscriptWord;
    const last = chunk[chunk.length - 1] as TranscriptWord;
    return {
      start: round(first.s, 3),
      end: round(Math.max(last.e, first.s + 0.2), 3),
      text: chunk.map((w) => (w as TranscriptWord).w).join(' '),
      words: chunk as TranscriptWord[],
    };
  });
}

function chunkByBudget<T>(
  items: T[],
  charBudget: number,
  wordsPerCue: number,
  toText: (item: T) => string = (i) => String(i),
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let length = 0;

  for (const item of items) {
    const text = toText(item);
    const projected = length ? length + 1 + text.length : text.length;
    const wordLimitHit = wordsPerCue > 0 && current.length >= wordsPerCue;

    if (current.length && (projected > charBudget || wordLimitHit)) {
      chunks.push(current);
      current = [item];
      length = text.length;
    } else {
      current.push(item);
      length = projected;
    }
  }
  if (current.length) chunks.push(current);
  return chunks;
}

/**
 * Build every cue for a clip, rebasing timings so 0 = the start of the clip.
 * Segments partially overlapping the clip are trimmed, not dropped.
 */
export function buildClipCaptions(
  segments: TranscriptSegmentData[],
  clipStart: number,
  clipEnd: number,
  style: CaptionStyleConfig,
  options: { keywords?: string[] } = {},
): CaptionCue[] {
  const cues: CaptionCue[] = [];

  for (const segment of segments) {
    if (segment.end <= clipStart || segment.start >= clipEnd) continue;
    for (const cue of segmentToCues(segment, style)) {
      const start = Math.max(cue.start, clipStart);
      const end = Math.min(cue.end, clipEnd);
      if (end - start < 0.08) continue;

      const words = cue.words
        ?.filter((w) => w.e > clipStart && w.s < clipEnd)
        .map((w) => ({
          ...w,
          s: round(Math.max(w.s, clipStart) - clipStart, 3),
          e: round(Math.min(w.e, clipEnd) - clipStart, 3),
        }));

      // A cue whose words were all trimmed away carries no usable text.
      const text = words?.length ? words.map((w) => w.w).join(' ') : cue.text;
      if (!text.trim()) continue;

      cues.push({
        start: round(start - clipStart, 3),
        end: round(end - clipStart, 3),
        text: text.trim(),
        words: words?.length ? words : undefined,
      });
    }
  }

  cues.sort((a, b) => a.start - b.start);

  // Never let two cues overlap — libass would stack them on top of each other.
  for (let i = 1; i < cues.length; i++) {
    if (cues[i].start < cues[i - 1].end) {
      cues[i - 1].end = round(Math.max(cues[i - 1].start + 0.08, cues[i].start), 3);
    }
  }

  if (style.highlightKeywords) applyKeywordEmphasis(cues, options.keywords);
  return cues.filter((c) => c.end > c.start);
}

/**
 * Mark the words worth emphasising. Preference goes to the clip's own
 * keywords and to numbers; failing those, the longest content word in each cue — which is a
 * surprisingly good proxy for the word carrying the meaning.
 */
export function applyKeywordEmphasis(cues: CaptionCue[], keywords?: string[]) {
  // Letters of any alphabet: "ninguém" must not become "ningum".
  const bare = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  // A keyword may be a phrase ("dois milhões"): each of its words counts, short connectors aside.
  const wanted = new Set(
    (keywords ?? [])
      .flatMap((k) => k.split(/\s+/))
      .map(bare)
      .filter((w) => w.length > 2 || /\p{N}/u.test(w)),
  );

  for (const cue of cues) {
    const tokens = cue.words?.map((w) => w.w) ?? cue.text.split(/\s+/);
    const emphasis: number[] = [];

    tokens.forEach((token, i) => {
      const clean = bare(token);
      // Numbers always stand out: "R$ 2 mil", "300 mil views" are what a viewer remembers.
      if (clean && (wanted.has(clean) || /\p{N}/u.test(clean))) emphasis.push(i);
    });

    if (!emphasis.length) {
      let bestIdx = -1;
      let bestLen = 4; // ignore short function words
      tokens.forEach((token, i) => {
        const clean = token.replace(/[^\p{L}\p{N}']/gu, '');
        if (clean.length > bestLen && contentWords(clean).length) {
          bestLen = clean.length;
          bestIdx = i;
        }
      });
      if (bestIdx >= 0) emphasis.push(bestIdx);
    }

    if (emphasis.length) cue.emphasis = emphasis;
  }
}

/** Apply the style's casing rule. Kept separate so the preview can reuse it. */
export function applyTextCase(text: string, textCase: CaptionStyleConfig['textCase']): string {
  if (textCase === 'upper') return text.toUpperCase();
  if (textCase === 'lower') return text.toLowerCase();
  return text;
}

/** Which cue is on screen at time `t` (clip-relative seconds)? */
export function cueAt(cues: CaptionCue[], t: number): CaptionCue | null {
  // Cues are sorted and non-overlapping, so a binary search is exact.
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (t < cue.start) hi = mid - 1;
    else if (t >= cue.end) lo = mid + 1;
    else return cue;
  }
  return null;
}

/**
 * The words of a cue, with timings. A cue built from a transcript has them;
 * one whose text was typed in the editor, or from a transcript without word
 * timings, gets them estimated — spread over the cue by length — so karaoke
 * and word-by-word still work instead of silently showing nothing. The
 * preview and the export both read words through here.
 */
export function cueWords(cue: Pick<CaptionCue, 'start' | 'end' | 'text' | 'words'>): TranscriptWord[] {
  const tokens = cue.text.split(/\s+/).filter(Boolean);
  if (cue.words?.length && cue.words.length === tokens.length) return cue.words;
  if (cue.words?.length && !tokens.length) return cue.words;
  return estimateWords(tokens, cue.start, cue.end);
}

/** Timings for `tokens` across [start, end], in proportion to their length. */
export function estimateWords(tokens: string[], start: number, end: number): TranscriptWord[] {
  if (!tokens.length) return [];
  const span = Math.max(0.05 * tokens.length, end - start);
  const weights = tokens.map((t) => t.length + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  const out: TranscriptWord[] = [];
  let cursor = start;
  tokens.forEach((w, i) => {
    const len = (weights[i] / total) * span;
    out.push({ w, s: round(cursor, 3), e: round(cursor + len, 3) });
    cursor += len;
  });
  return out;
}

/** How long a word stays on screen in word-by-word mode, at least. */
export const WORD_MIN_SEC = 0.12;

/**
 * Which word is lit at `t`. Karaoke and active-word: the last word that has started — it
 * stays lit through the pause after it, so the highlight never blinks off
 * between words. Word-by-word: the word on screen, or -1 in a gap. The ASS
 * export is built from the same rule (see ass.ts).
 */
export function activeWord(words: TranscriptWord[], t: number, mode: 'karaoke' | 'active-word' | 'word-by-word'): number {
  let last = -1;
  for (let i = 0; i < words.length; i++) {
    if (words[i].s <= t) last = i;
    else break;
  }
  if (mode !== 'word-by-word' || last < 0) return last;
  const w = words[last];
  return t < Math.max(w.e, w.s + WORD_MIN_SEC) ? last : -1;
}

