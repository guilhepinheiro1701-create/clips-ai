/**
 * Pause removal: finding the dead air in a clip, and mapping everything else
 * onto the shorter timeline that is left.
 *
 * Shared by the server (which finds pauses and renders), and the editor
 * (which skips them in the preview and shows them on the timeline), so the
 * preview drops exactly what the render drops.
 *
 * Removed ranges are stored in *source* seconds, not clip seconds. Clip-
 * relative times shift under a trim — the auto-zoom plan was stored that way
 * and every punch drifted when the start moved — while source times stay put.
 */
import type { CaptionCue, TextOverlay, TranscriptWord } from '@/types';
import { round } from '@/lib/utils';

export interface TimeRange {
  start: number;
  end: number;
}

export interface PauseSettings {
  enabled: boolean;
  /** Only gaps between words at least this long are removed. */
  minPauseSec: number;
  /** The ranges removed, in source seconds. */
  ranges: TimeRange[];
  /** Hesitation sounds ("um", "uh", "éé", "hã") were cut along with the pauses. */
  fillers?: boolean;
  /** Stutters were cut: a word said twice in a row keeps only its last take. */
  repeats?: boolean;
}

export const DEFAULT_MIN_PAUSE_SEC = 0.6;

/**
 * The gap cut automatically when a clip is made. Shorter than the editor's
 * default: in a Short every half-second of silence is a reason to swipe.
 */
export const AUTO_MIN_PAUSE_SEC = 0.5;

/**
 * Speech kept either side of a cut. Word timings from a recogniser are a few
 * tens of milliseconds loose; cutting right at them clips consonants.
 */
export const KEEP_AROUND_WORDS_SEC = 0.12;

/** A cut shorter than this is not worth the jump it causes. */
const MIN_CUT_SEC = 0.2;

/**
 * Above this share of the clip's peak loudness, a gap between words is not
 * dead air — it is a laugh, a gunshot, a reaction — and is kept.
 */
export const QUIET_LEVEL = 0.3;

export function findPauses(options: {
  /** Words in source seconds. */
  words: TranscriptWord[];
  clipStart: number;
  clipEnd: number;
  minPauseSec: number;
  /** Mean loudness of a source-time range, 0-1 against the clip's peak. Omit to judge by words alone. */
  loudness?: (start: number, end: number) => number;
}): TimeRange[] {
  const { clipStart, clipEnd, minPauseSec, loudness } = options;
  const words = options.words
    .filter((w) => w.e > clipStart && w.s < clipEnd)
    .sort((a, b) => a.s - b.s);

  const out: TimeRange[] = [];
  // Only *between* words: the silence before the first word and after the
  // last is where the clip starts and ends, and that is the trim's job.
  for (let i = 1; i < words.length; i++) {
    const gap = words[i].s - words[i - 1].e;
    if (gap < minPauseSec) continue;

    const start = words[i - 1].e + KEEP_AROUND_WORDS_SEC;
    const end = words[i].s - KEEP_AROUND_WORDS_SEC;
    if (end - start < MIN_CUT_SEC) continue;
    if (loudness && loudness(start, end) > QUIET_LEVEL) continue;

    out.push({ start: round(start, 3), end: round(end, 3) });
  }
  return out;
}

/**
 * Sounds that are only hesitation, never meaning. Deliberately narrower than
 * the scorer's filler list: "like", "tipo", "então", "you know" carry meaning
 * often enough that cutting them by rule would change what was said.
 */
const HESITATIONS = new Set([
  'um', 'umm', 'uhm', 'uh', 'uhh', 'er', 'erm', 'hmm', 'hm', 'mm', 'mmm', 'eh', 'ehh',
  'é', 'éé', 'ééé', 'ée', 'ãh', 'ã', 'hã', 'ahn', 'han', 'hum', 'humm', 'eee', 'ee', 'em',
]);

const bareWord = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/** Whether a recognised word is only a hesitation sound. */
export function isHesitation(word: string): boolean {
  const b = bareWord(word);
  // Stretched spellings ("ééééé", "hmmmm", "uhhhh") count too.
  return HESITATIONS.has(b) || HESITATIONS.has(b.replace(/(.)\1{2,}/gu, '$1$1')) || HESITATIONS.has(b.replace(/(.)\1+/gu, '$1'));
}

/**
 * Speech cleanup: the hesitations ("um", "éé") and, optionally, the stutters
 * ("eu eu acho") inside a clip, as ranges to cut in source seconds.
 *
 * A cut runs from just after the word before to just before the word after,
 * so the silence around a hesitation goes with it and the join lands between
 * two real words. Only words with a neighbour on both sides inside the clip
 * are cut: the first and last words are where the clip starts and ends, and
 * the opening is the lead-in trim's job.
 */
export function findFillers(options: {
  words: TranscriptWord[];
  clipStart: number;
  clipEnd: number;
  fillers: boolean;
  repeats: boolean;
}): TimeRange[] {
  const words = options.words
    .filter((w) => w.e > options.clipStart && w.s < options.clipEnd && w.e > w.s)
    .sort((a, b) => a.s - b.s);
  const cut = new Array<boolean>(words.length).fill(false);
  for (let i = 1; i < words.length - 1; i++) {
    if (options.fillers && isHesitation(words[i].w)) cut[i] = true;
    // "eu eu acho": the first take goes. Only quick repeats of a short word —
    // "não, não, não" said slowly is emphasis, not a stutter.
    const here = bareWord(words[i].w);
    const next = bareWord(words[i + 1].w);
    if (options.repeats && here && here === next && here.length <= 6 && words[i + 1].s - words[i].e < 0.35) cut[i] = true;
  }

  const out: TimeRange[] = [];
  for (let i = 1; i < words.length - 1; i++) {
    if (!cut[i]) continue;
    // A run of cut words is one cut, between the real words either side.
    let j = i;
    while (j + 1 < words.length - 1 && cut[j + 1]) j++;
    const before = words[i - 1];
    const after = words[j + 1];
    // Half the usual margin: the words either side are real speech, but
    // whisper often lets a hesitation run into them.
    const start = Math.max(before.e, Math.min(words[i].s, before.e + KEEP_AROUND_WORDS_SEC / 2));
    const end = Math.min(after.s, Math.max(words[j].e, after.s - KEEP_AROUND_WORDS_SEC / 2));
    if (end - start >= 0.08) out.push({ start: round(start, 3), end: round(end, 3) });
    i = j;
  }
  return out;
}

/** Ranges from several finders as one sorted list without overlaps. */
export function mergeRanges(ranges: TimeRange[]): TimeRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const out: TimeRange[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + 0.02) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

/**
 * The removed ranges that fall inside a clip, in clip seconds, sorted and
 * merged. Everything downstream works from this.
 */
export function clipRemovals(ranges: TimeRange[], clipStart: number, clipEnd: number): TimeRange[] {
  const duration = clipEnd - clipStart;
  const inside = ranges
    .map((r) => ({ start: Math.max(0, r.start - clipStart), end: Math.min(duration, r.end - clipStart) }))
    .filter((r) => r.end - r.start > 0.01)
    .sort((a, b) => a.start - b.start);

  const merged: TimeRange[] = [];
  for (const r of inside) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  // Never remove the whole clip.
  const removed = merged.reduce((sum, r) => sum + (r.end - r.start), 0);
  return removed >= duration - 0.5 ? [] : merged.map((r) => ({ start: round(r.start, 3), end: round(r.end, 3) }));
}

/** The stretches that survive, in clip seconds. */
export function keptSegments(duration: number, removed: TimeRange[]): TimeRange[] {
  const kept: TimeRange[] = [];
  let cursor = 0;
  for (const r of removed) {
    if (r.start > cursor) kept.push({ start: cursor, end: r.start });
    cursor = Math.max(cursor, r.end);
  }
  if (cursor < duration) kept.push({ start: cursor, end: duration });
  return kept;
}

export function outputDuration(duration: number, removed: TimeRange[]): number {
  return round(duration - removed.reduce((sum, r) => sum + (r.end - r.start), 0), 3);
}

/** Clip time → output time. A time inside a removed range lands on the cut. */
export function toOutputTime(t: number, removed: TimeRange[]): number {
  let shift = 0;
  for (const r of removed) {
    if (t >= r.end) shift += r.end - r.start;
    else if (t > r.start) return round(r.start - shift, 4);
    else break;
  }
  return round(t - shift, 4);
}

/** Output time → clip time. */
export function toSourceTime(outT: number, removed: TimeRange[]): number {
  let t = outT;
  for (const r of removed) {
    if (t >= r.start) t += r.end - r.start;
    else break;
  }
  return round(t, 4);
}

/** Output times at which one kept stretch butts against the next. */
export function joinTimes(removed: TimeRange[]): number[] {
  return removed.map((r) => toOutputTime(r.start, removed));
}

/** Whether a clip time falls inside a removed range. */
export function removedAt(t: number, removed: TimeRange[]): TimeRange | null {
  return removed.find((r) => t >= r.start && t < r.end) ?? null;
}

/**
 * Captions on the output timeline. Words inside a cut go (there should be
 * none — cuts sit between words — but a user-edited cue can straddle one), and
 * a cue left with nothing in it goes with them.
 */
export function remapCues(cues: CaptionCue[], removed: TimeRange[]): CaptionCue[] {
  if (!removed.length) return cues;
  const out: CaptionCue[] = [];
  for (const cue of cues) {
    const start = toOutputTime(cue.start, removed);
    const end = toOutputTime(cue.end, removed);
    if (end - start < 0.05) continue;

    let words = cue.words;
    if (words?.length) {
      words = words
        .filter((w) => !removed.some((r) => w.s >= r.start && w.e <= r.end))
        .map((w) => ({ ...w, s: toOutputTime(w.s, removed), e: toOutputTime(w.e, removed) }));
      if (!words.length) continue;
    }
    out.push({
      ...cue,
      start,
      end,
      ...(words ? { words, text: cue.words?.length === words.length ? cue.text : words.map((w) => w.w).join(' ') } : {}),
    });
  }
  return out;
}

export function remapOverlays(overlays: TextOverlay[], removed: TimeRange[]): TextOverlay[] {
  if (!removed.length) return overlays;
  return overlays
    .map((o) => ({ ...o, start: toOutputTime(o.start, removed), end: toOutputTime(o.end, removed) }))
    .filter((o) => o.end - o.start > 0.05);
}

/**
 * The zoom plan on the output timeline.
 *
 * Keyframes inside a cut are dropped and the zoom is pinned either side of the
 * join, so a punch that spans a cut jumps with the picture — which is what a
 * jump cut does anyway — instead of easing across footage that is gone.
 */
export function remapZoomKeyframes(
  keyframes: Array<{ t: number; z: number }>,
  removed: TimeRange[],
  zoomAt: (t: number) => number,
): Array<{ t: number; z: number }> {
  if (!removed.length || !keyframes.length) return keyframes;
  const out: Array<{ t: number; z: number }> = [];
  for (const k of keyframes) {
    if (removedAt(k.t, removed)) continue;
    out.push({ t: toOutputTime(k.t, removed), z: k.z });
  }
  for (const r of removed) {
    const at = toOutputTime(r.start, removed);
    // Just before the join the old picture, just after it the new one.
    out.push({ t: round(Math.max(0, at - 0.001), 4), z: round(zoomAt(r.start), 4) });
    out.push({ t: at, z: round(zoomAt(r.end), 4) });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}
