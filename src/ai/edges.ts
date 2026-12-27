/**
 * The last half-second at each end of a cut.
 *
 * Everything upstream places a clip on sentences: transcript lines, speech
 * pauses, scene cuts. Those are accurate to a few hundred milliseconds — and a
 * few hundred milliseconds is exactly the difference between a clip that
 * opens on a clean breath and one that opens on "—ly the best", or ends with
 * the next word's first syllable. An editor fixes this by eye on the
 * waveform; this does the same with the word timings and the loudness
 * envelope:
 *
 *   - the clip starts in the quietest moment of the short gap before its
 *     first word (never earlier than the end of the word before it), and
 *   - ends in the quietest moment of the gap after its last word (never later
 *     than the start of the word after it).
 *
 * A clip that begins or ends mid-word takes in that word when it is nearly
 * all inside, and leaves it out otherwise. Edges only move a little; a window
 * with no words near an edge keeps that edge as it was.
 */
import type { EnergyEnvelope } from '@/video/audio-energy';
import { energyAt } from '@/video/audio-energy';
import { round } from '@/lib/utils';
import { continuesSentence, isLeadIn, isShowTalk, startsAbruptly, stripLeadIn } from './linguistics';
import type { TranscriptSegmentData, TranscriptWord } from '@/types';

/** Longest silence kept in front of the first word / after the last. */
const LEAD_IN = 0.35;
const TAIL_OUT = 0.45;
/** A word cut by the edge is taken in whole when at most this much of it is outside. */
const TAKE_WORD = 0.6;

/** Every word with a timing, in order, from the segments overlapping [from, to]. */
export function wordsBetween(segments: TranscriptSegmentData[], from: number, to: number): TranscriptWord[] {
  const out: TranscriptWord[] = [];
  for (const seg of segments) {
    if (seg.end < from || seg.start > to || !seg.words?.length) continue;
    for (const w of seg.words) if (w.e > from && w.s < to && w.e > w.s) out.push(w);
  }
  return out.sort((a, b) => a.s - b.s);
}

/** The quietest instant in [lo, hi]; ties go to `prefer`'s side. */
function valley(energy: EnergyEnvelope, lo: number, hi: number, prefer: 'early' | 'late'): number {
  const step = 1 / energy.hz;
  let best = prefer === 'late' ? hi : lo;
  let bestV = Infinity;
  for (let t = lo; t <= hi + 1e-9; t += step) {
    const v = energyAt(energy, t);
    if (v < bestV - 1e-6 || (prefer === 'late' && Math.abs(v - bestV) <= 1e-6)) {
      bestV = v;
      best = t;
    }
  }
  return best;
}

export function settleEdges(
  window: { start: number; end: number },
  words: TranscriptWord[],
  energy: EnergyEnvelope | undefined,
  bounds: { start: number; end: number },
): { start: number; end: number } {
  if (!words.length) return window;
  let { start, end } = window;

  // --- Start: the first word heard, entered from the quiet before it.
  let i = words.findIndex((w) => w.e > start + 0.05);
  if (i >= 0 && words[i].s < start - 0.02 && start - words[i].s > TAKE_WORD) i++; // mostly cut off: skip it
  const first = i >= 0 ? words[i] : undefined;
  if (first && first.s < end - 1 && Math.abs(first.s - start) <= 1.5) {
    const previousEnd = i > 0 ? words[i - 1].e : first.s - LEAD_IN;
    const lo = Math.max(bounds.start, previousEnd, first.s - LEAD_IN);
    const hi = Math.max(lo, first.s - 0.02);
    start = energy ? valley(energy, lo, hi, 'late') : Math.max(lo, first.s - 0.15);
  }

  // --- End: the last word heard, left through the quiet after it.
  let j = -1;
  for (let k = words.length - 1; k >= 0; k--) {
    if (words[k].s < end - 0.05) {
      j = k;
      break;
    }
  }
  if (j >= 0 && words[j].e > end + 0.02 && words[j].e - end > TAKE_WORD) j--; // mostly outside: end before it
  const last = j >= 0 ? words[j] : undefined;
  if (last && last.e > start + 1 && Math.abs(last.e - end) <= 1.5) {
    const nextStart = j + 1 < words.length ? words[j + 1].s : last.e + TAIL_OUT;
    const lo = Math.min(bounds.end, last.e + 0.03);
    const hi = Math.max(lo, Math.min(bounds.end, nextStart, last.e + TAIL_OUT));
    end = energy ? valley(energy, lo, hi, 'early') : Math.min(hi, last.e + 0.2);
  }

  start = Math.max(bounds.start, start);
  end = Math.min(bounds.end, end);
  // Small moves only: anything that changed the clip's length a lot is a
  // misread of the timings, not a better edge.
  const before = window.end - window.start;
  if (end - start < Math.max(1, before - 3) || end - start > before + 3) return window;
  return { start: round(start, 3), end: round(end, 3) };
}

/**
 * Cut a throat-clearing opening: when a clip starts on "so, um, então, tipo"
 * before the sentence that matters, it starts at that sentence instead. The
 * first second decides whether anyone stays, and "então, tipo…" spends it.
 * At most four such words and three seconds go, and never so much that the
 * clip loses more than a fifth of its length.
 */
export function skipLeadIn(window: { start: number; end: number }, words: TranscriptWord[]): { start: number; end: number } {
  const i = words.findIndex((w) => w.e > window.start + 0.05);
  if (i < 0) return window;
  let k = 0;
  while (k < 4 && i + k < words.length - 1 && isLeadIn(words[i + k].w) && words[i + k].e - window.start <= 3) k++;
  if (!k) return window;
  const next = words[i + k];
  const duration = window.end - window.start;
  if (next.s >= window.end || window.end - next.s < duration * 0.8) return window;
  return { start: round(Math.max(window.start, next.s), 3), end: window.end };
}


/**
 * Open on the moment and stop on it: whole lines of show talk ("como vocês
 * estão?", "próxima pergunta", "valeu, galera") go from both ends, and an
 * opening that hangs on what came before ("mas aí ele…") gives way to the next
 * sentence that stands by itself. Never more than eight seconds or a third of
 * the clip, and never below `minSec`: a full clip with a soft start is better
 * than a stub.
 */
export function trimShowTalk(
  window: { start: number; end: number },
  segments: Array<Pick<TranscriptSegmentData, 'start' | 'end' | 'text'>>,
  minSec: number,
): { start: number; end: number } {
  const lines = segments.filter((s) => s.text.trim() && s.end > window.start + 0.3 && s.start < window.end - 0.3).sort((a, b) => a.start - b.start);
  if (lines.length < 3) return window;
  // What was said just before the clip: a line that finishes that sentence is no opening.
  const previous = segments.filter((s) => s.text.trim() && s.end <= lines[0].start + 0.05 && lines[0].start - s.end < 1).sort((a, b) => b.end - a.end)[0];
  const hangs = (k: number) => startsAbruptly(stripLeadIn(lines[k].text)) || continuesSentence((lines[k - 1] ?? previous)?.text, lines[k].text);
  const most = Math.min(8, (window.end - window.start) / 3);
  let [i, j] = [0, lines.length - 1];
  const room = (from: number, to: number) =>
    to > from && lines[from].start - window.start + (window.end - lines[to].end) <= most && lines[to].end - lines[from].start >= minSec;

  while (isShowTalk(lines[i].text) && room(i + 1, j)) i++;
  if (hangs(i)) {
    const next = lines.findIndex((l, k) => k > i && !hangs(k) && !isShowTalk(l.text));
    if (next > i && next <= i + 2 && room(next, j)) i = next;
  }
  while (isShowTalk(lines[j].text) && room(i, j - 1)) j--;

  return {
    start: i > 0 ? round(Math.max(window.start, lines[i].start), 3) : window.start,
    end: j < lines.length - 1 ? round(Math.min(window.end, lines[j].end), 3) : window.end,
  };
}
