/**
 * Caption timeline operations.
 *
 * Pure functions so the editor's trickiest logic — splitting a cue at a
 * playhead, merging neighbours, keeping cues ordered and non-overlapping after
 * a drag — is unit-testable rather than tangled into a component.
 *
 * Every function returns a new array; nothing mutates its input.
 */
import type { CaptionCue, TranscriptWord } from '@/types';
import { clamp, round } from '@/lib/utils';
import { estimateWords } from './build';

/** Shortest cue we will ever produce, in seconds. */
export const MIN_CUE_DURATION = 0.12;

function sortCues(cues: CaptionCue[]): CaptionCue[] {
  return [...cues].sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * Split a cue at `time` (clip-relative).
 *
 * Word timings, when present, decide where the text divides — so a split lands
 * between words rather than mid-word. Falls back to a proportional character
 * split when there are no word timings.
 */
export function splitCue(cues: CaptionCue[], index: number, time: number): CaptionCue[] {
  const cue = cues[index];
  if (!cue) return cues;

  const at = clamp(time, cue.start + MIN_CUE_DURATION, cue.end - MIN_CUE_DURATION);
  if (at <= cue.start || at >= cue.end) return cues;

  let firstText: string;
  let secondText: string;
  let firstWords: TranscriptWord[] | undefined;
  let secondWords: TranscriptWord[] | undefined;

  if (cue.words?.length) {
    const before = cue.words.filter((w) => w.s < at);
    const after = cue.words.filter((w) => w.s >= at);

    // A split before the first or after the last word yields an empty half.
    if (!before.length || !after.length) {
      const mid = Math.max(1, Math.floor(cue.words.length / 2));
      firstWords = cue.words.slice(0, mid);
      secondWords = cue.words.slice(mid);
    } else {
      firstWords = before;
      secondWords = after;
    }

    firstText = firstWords.map((w) => w.w).join(' ');
    secondText = secondWords.map((w) => w.w).join(' ');
  } else {
    const words = cue.text.split(/\s+/).filter(Boolean);
    const ratio = (at - cue.start) / Math.max(0.001, cue.end - cue.start);
    const splitIndex = clamp(Math.round(words.length * ratio), 1, Math.max(1, words.length - 1));
    firstText = words.slice(0, splitIndex).join(' ');
    secondText = words.slice(splitIndex).join(' ');
  }

  const first: CaptionCue = {
    start: round(cue.start, 3),
    end: round(at, 3),
    text: firstText || cue.text,
    words: firstWords,
  };
  const second: CaptionCue = {
    start: round(at, 3),
    end: round(cue.end, 3),
    text: secondText || cue.text,
    words: secondWords,
  };

  return [...cues.slice(0, index), first, second, ...cues.slice(index + 1)];
}

/** Merge a cue with the one after it. */
export function mergeCues(cues: CaptionCue[], index: number): CaptionCue[] {
  const current = cues[index];
  const next = cues[index + 1];
  if (!current || !next) return cues;

  const merged: CaptionCue = {
    start: round(Math.min(current.start, next.start), 3),
    end: round(Math.max(current.end, next.end), 3),
    text: `${current.text} ${next.text}`.replace(/\s+/g, ' ').trim(),
    words:
      current.words && next.words
        ? [...current.words, ...next.words].sort((a, b) => a.s - b.s)
        : undefined,
  };

  return [...cues.slice(0, index), merged, ...cues.slice(index + 2)];
}

export function deleteCue(cues: CaptionCue[], index: number): CaptionCue[] {
  if (index < 0 || index >= cues.length) return cues;
  return [...cues.slice(0, index), ...cues.slice(index + 1)];
}

export function updateCueText(cues: CaptionCue[], index: number, text: string): CaptionCue[] {
  const cue = cues[index];
  if (!cue) return cues;
  // Editing the text invalidates the word timings — they no longer describe it.
  const changed = text.trim() !== cue.text.trim();
  return cues.map((c, i) =>
    i === index ? { ...c, text, words: changed ? retime(c, text) : c.words, emphasis: changed ? undefined : c.emphasis } : c,
  );
}

/**
 * Move or resize a cue, then restore ordering and remove overlaps.
 * Neighbours are nudged rather than deleted, so an edit never silently drops
 * someone's caption.
 */
export function moveCue(
  cues: CaptionCue[],
  index: number,
  start: number,
  end: number,
  clipDuration: number,
): CaptionCue[] {
  const cue = cues[index];
  if (!cue) return cues;

  const nextStart = clamp(start, 0, Math.max(0, clipDuration - MIN_CUE_DURATION));
  const nextEnd = clamp(end, nextStart + MIN_CUE_DURATION, clipDuration);

  // Moved whole, its words go with it; stretched by an edge, they stay where they are said.
  const by = nextStart - cue.start;
  const moved = Math.abs(nextEnd - cue.end - by) < 0.002;
  const words = moved && Math.abs(by) > 0.0005 ? cue.words?.map((w) => ({ ...w, s: round(w.s + by, 3), e: round(w.e + by, 3) })) : cue.words;
  const updated = cues.map((c, i) =>
    i === index ? { ...c, start: round(nextStart, 3), end: round(nextEnd, 3), words } : c,
  );

  return normalizeCues(updated, clipDuration);
}

/** Insert a cue at `time`, sized to fit the gap it lands in. */
export function insertCue(cues: CaptionCue[], time: number, clipDuration: number, text = 'Nova fala'): CaptionCue[] {
  const at = clamp(time, 0, Math.max(0, clipDuration - MIN_CUE_DURATION));

  // Find the largest span available at this point without displacing anything.
  const after = cues.find((c) => c.start >= at);
  const before = [...cues].reverse().find((c) => c.end <= at);

  const lowerBound = before ? Math.max(at, before.end) : at;
  const upperBound = after ? after.start : clipDuration;
  const available = upperBound - lowerBound;

  if (available < MIN_CUE_DURATION) {
    // No room here: append at the end instead of silently doing nothing.
    const last = cues[cues.length - 1];
    const start = last ? Math.min(last.end, clipDuration - MIN_CUE_DURATION) : 0;
    return normalizeCues(
      [...cues, { start: round(start, 3), end: round(Math.min(start + 2, clipDuration), 3), text }],
      clipDuration,
    );
  }

  const end = Math.min(lowerBound + Math.min(2, available), upperBound);
  return normalizeCues(
    [...cues, { start: round(lowerBound, 3), end: round(end, 3), text }],
    clipDuration,
  );
}

/**
 * Sort, clamp and de-overlap a cue list.
 * libass stacks overlapping subtitles on top of each other, so overlaps are a
 * rendering bug, not a cosmetic one.
 */
export function normalizeCues(cues: CaptionCue[], clipDuration: number): CaptionCue[] {
  const sorted = sortCues(cues)
    .map((c) => ({
      ...c,
      start: round(clamp(c.start, 0, clipDuration), 3),
      end: round(clamp(c.end, 0, clipDuration), 3),
      // A word cut by the clip's edge keeps its place in the line: only its time stays inside.
      ...(c.words?.some((w) => w.s < 0 || w.e < 0) ? { words: c.words.map((w) => ({ ...w, s: Math.max(0, w.s), e: Math.max(0, w.e) })) } : {}),
    }))
    .filter((c) => c.end > c.start);

  for (let i = 1; i < sorted.length; i++) {
    const previous = sorted[i - 1];
    const current = sorted[i];
    if (current.start < previous.end) {
      // Pull the earlier cue's end back, never past its own start.
      previous.end = round(Math.max(previous.start + MIN_CUE_DURATION, current.start), 3);
      if (previous.end > current.start) {
        current.start = round(Math.min(previous.end, current.end - MIN_CUE_DURATION), 3);
      }
    }
  }

  return sorted.filter((c) => c.end - c.start >= MIN_CUE_DURATION * 0.5);
}

/** Shift every cue by `delta`, dropping anything pushed outside the clip. */
export function shiftCues(cues: CaptionCue[], delta: number, clipDuration: number): CaptionCue[] {
  return normalizeCues(
    cues.map((c) => ({
      ...c,
      start: c.start + delta,
      end: c.end + delta,
      words: c.words?.map((w) => ({ ...w, s: w.s + delta, e: w.e + delta })),
    })),
    clipDuration,
  );
}

/** Index of the cue containing `time`, or the nearest one before it. */
export function cueIndexAt(cues: CaptionCue[], time: number): number {
  for (let i = 0; i < cues.length; i++) {
    if (time >= cues[i].start && time < cues[i].end) return i;
  }
  return -1;
}

export function nextCueIndex(cues: CaptionCue[], time: number): number {
  const index = cues.findIndex((c) => c.start > time + 0.001);
  return index === -1 ? Math.max(0, cues.length - 1) : index;
}

export function previousCueIndex(cues: CaptionCue[], time: number): number {
  for (let i = cues.length - 1; i >= 0; i--) {
    if (cues[i].start < time - 0.001) return i;
  }
  return 0;
}

/**
 * Word timings for edited text. A fixed typo keeps the words where they
 * were; a rewrite with a different number of words is spread over the time
 * the old words took. Without this, any edit dropped the timings and the
 * cue lost its karaoke highlight.
 */
function retime(cue: CaptionCue, text: string): CaptionCue['words'] {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (!tokens.length) return undefined;
  const old = cue.words ?? [];
  if (old.length === tokens.length) return old.map((w, i) => ({ ...w, w: tokens[i] }));
  const from = old.length ? old[0].s : cue.start;
  const to = old.length ? old[old.length - 1].e : cue.end;
  return estimateWords(tokens, from, to);
}

