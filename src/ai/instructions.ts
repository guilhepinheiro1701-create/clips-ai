/**
 * What the user asked for, in their own words, and the part of the video they
 * want clipped.
 *
 * OpusClip's ClipAnything takes a prompt ("every time he mentions his dad"),
 * Descript a "topic, goal or criteria", Vizard a keyword list. Here it is one
 * free-text field: it travels in the shared context of every AI pass (the
 * brief, discovery, the judge, the ranking, titles), and without a model it
 * still nudges the built-in scoring towards windows that use its words.
 *
 * The vocabulary — names, slang, product terms — is the other half: it is the
 * initial prompt for whisper (which then spells "Gaules" and "Cblol" right)
 * and is in the context titles are written with.
 */
import type { ClipCandidate, ProcessingOptions, TranscriptSegmentData } from '@/types';
import { round } from '@/lib/utils';

export interface TimeRange {
  start: number;
  end: number;
}

/**
 * The part of the source to work on, or null for all of it. A range shorter
 * than a few seconds is a slip of the hand, not a request, and is ignored.
 */
export function processingRange(
  options: Pick<ProcessingOptions, 'rangeStartSec' | 'rangeEndSec'>,
  durationSec: number,
): TimeRange | null {
  const start = Math.max(0, options.rangeStartSec ?? 0);
  const end = Math.min(durationSec > 0 ? durationSec : Infinity, options.rangeEndSec ?? Infinity);
  if (!Number.isFinite(end) && start === 0) return null;
  const to = Number.isFinite(end) ? end : durationSec;
  if (!(to > start + 5)) return null;
  if (start <= 0.5 && durationSec > 0 && to >= durationSec - 0.5) return null;
  return { start: round(start, 3), end: round(to, 3) };
}

/** Whether a transcript made for `covered` (null = the whole file) holds everything in `wanted`. */
export function rangeCovers(covered: TimeRange | null, wanted: TimeRange | null): boolean {
  if (!covered) return true;
  if (!wanted) return false;
  return covered.start <= wanted.start + 0.5 && covered.end >= wanted.end - 0.5;
}

/** The segments that lie inside the range (a sentence cut by an edge stays out). */
export function segmentsInRange(segments: TranscriptSegmentData[], range: TimeRange | null): TranscriptSegmentData[] {
  if (!range) return segments;
  return segments.filter((s) => s.start >= range.start - 0.25 && s.end <= range.end + 0.25);
}

export function windowInRange(w: { start: number; end: number }, range: TimeRange | null): boolean {
  return !range || (w.start >= range.start - 0.25 && w.end <= range.end + 0.25);
}

/** The lines the context of every AI request carries. */
export function instructionLines(options: Pick<ProcessingOptions, 'instructions' | 'vocabulary'>): string[] {
  const out: string[] = [];
  const ask = options.instructions?.replace(/\s+/g, ' ').trim();
  if (ask) {
    out.push(
      `THE CREATOR ASKED FOR: "${ask}". Prefer the moments that match this request. ` +
        'A moment that does not match it needs to be clearly exceptional to be picked, and a match still has to work as a clip on its own.',
    );
  }
  const terms = vocabularyTerms(options.vocabulary);
  if (terms.length) out.push(`Names and terms, spelled the way the creator spells them: ${terms.join(', ')}`);
  return out;
}

/** The vocabulary as a list: comma, semicolon or newline separated. */
export function vocabularyTerms(vocabulary: string | undefined): string[] {
  if (!vocabulary) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of vocabulary.split(/[,;\n]+/)) {
    const t = raw.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
    if (out.length >= 40) break;
  }
  return out;
}

/**
 * The whisper initial prompt. whisper.cpp keeps the last ~224 tokens of it, so
 * it is short: the terms as a sentence in which they appear, which is what
 * makes the decoder favour those spellings.
 */
export function whisperPrompt(vocabulary: string | undefined): string | undefined {
  const terms = vocabularyTerms(vocabulary);
  if (!terms.length) return undefined;
  return terms.join(', ').slice(0, 600);
}

const STOP = new Set(
  (
    'a o as os um uma uns umas de do da dos das em no na nos nas por para pra com sem que quando onde como e ou mas se ' +
    'ele ela eles elas eu voce você isso esse essa este esta todo toda todos todas cada sobre ao aos seu sua momento momentos ' +
    'clipe clipes clip clips video vídeo the an of to in on at for with and or but when where how what that this those these ' +
    'every each all any about he she they his her their him moment moments find show me some part parts'
  ).split(' '),
);

const stem = (w: string) => w.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The words of a request that say what to look for. */
export function requestKeywords(instructions: string | undefined): string[] {
  if (!instructions) return [];
  const out = new Set<string>();
  for (const raw of instructions.split(/\s+/)) {
    const w = stem(raw);
    if (w.length < 3 || STOP.has(w)) continue;
    out.add(w);
  }
  return [...out].slice(0, 12);
}

/**
 * How much of a window's text answers the request, 0-1: the share of the
 * request's keywords it uses, with a prefix match so "pai" finds "pais" and
 * "jogada" finds "jogadas".
 */
export function requestMatch(text: string, keywords: string[]): number {
  if (!keywords.length || !text) return 0;
  const words = new Set(text.split(/\s+/).map(stem).filter((w) => w.length >= 3));
  let hits = 0;
  for (const k of keywords) {
    const root = k.length > 5 ? k.slice(0, k.length - 2) : k;
    for (const w of words) {
      if (w === k || w.startsWith(root)) {
        hits++;
        break;
      }
    }
  }
  return hits / keywords.length;
}

/**
 * The built-in engine cannot read a request, but it can see whether a window
 * uses its words. Matching windows gain up to 12 points, so with no model a
 * request for "the moments he talks about his dad" still brings those up.
 * With a model the request is in its context and this is a small tiebreak.
 */
export function boostForRequest(candidates: ClipCandidate[], instructions: string | undefined, strength = 12): ClipCandidate[] {
  const keywords = requestKeywords(instructions);
  if (!keywords.length) return candidates;
  return candidates.map((c) => {
    const match = requestMatch(c.transcript, keywords);
    if (match <= 0) return c;
    const total = Math.min(100, round(c.score.total + strength * match, 2));
    return { ...c, score: { ...c.score, total } };
  });
}

/** h:mm:ss or m:ss, for saying which part of the video is worked on. */
export function formatClock(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** "1:02:03", "12:30", "90" → seconds; empty or unreadable → null. */
export function parseClock(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d+(?::\d{1,2}){0,2}$/.test(t)) return null;
  return t.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}
