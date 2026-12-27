/**
 * AI clip discovery: the model reads the transcript and proposes the clips.
 *
 * Before this the model only ever *graded*: the heuristic engine cut windows,
 * and an LLM gave marks to the top eighteen. It never saw the rest of the
 * video, so a great moment the heuristics ranked nineteenth was invisible to
 * it, and it could not move a boundary — a clip that should open on its
 * punchline two sentences later started where the heuristics put it.
 *
 * Here the model reads the whole transcript, a few minutes at a time, and
 * points at moments by *line number*: where the clip starts, where it ends,
 * and which line is the hook. Line numbers, not timestamps — language models
 * are unreliable with times but reliable at "line 14 to line 22", and every
 * line maps back to exact times from the transcript. What comes back is
 * validated, fitted to the duration bounds, and joins the heuristic
 * candidates in the same scoring and selection, so the AI's picks have to
 * earn their place like everything else.
 */
import type { AIProvider } from './providers/types';
import { ProviderError } from './providers/types';
import type { CandidateWindow } from './segmentation';
import type { ContentFocus, ScoreFactor, TranscriptSegmentData } from '@/types';
import { clamp, round } from '@/lib/utils';
import { CHAMPION_MOMENTS } from './champions';
import { OPENING_TEST, STRANGER_PROPS, STRANGER_TEST, openingHook, readStranger, strangerFails, type StrangerMarks } from './stranger';
import { MOMENT_KINDS, isMomentKind, playbookPrompt, type MomentKind } from './moment-kinds';

export interface TranscriptLine {
  id: number;
  start: number;
  end: number;
  text: string;
  speaker: string | null;
  /** Indices of the transcript segments this line came from. */
  segmentIndices: number[];
}

export interface ClipProposal {
  startLine: number;
  endLine: number;
  /** The line that should open the clip, if it is not the first. */
  hookLine: number | null;
  title: string;
  reason: string;
  /** The model's own marks, 0-10. */
  scores: { hook: number; payoff: number; standalone: number; emotion: number };
  /** Would anyone's mother watch it, would a stranger stay for half. */
  stranger?: StrangerMarks;
  /** Which ideal kind of moment it is. */
  kind?: MomentKind | null;
}

/** A window proposed by the model, with what the model said about it. */
export interface AiWindow extends CandidateWindow {
  ai: { title: string; reason: string; hints: Partial<Record<ScoreFactor, number>>; kind: MomentKind | null };
}

/** Very short segments are merged so a line is a thought, not a breath. */
const MIN_LINE_SEC = 2.5;
/** Minutes of transcript the model reads per request. */
const CHUNK_SEC = 7 * 60;
/** Each chunk starts this far back, so a moment on a boundary is seen whole. */
const OVERLAP_SEC = 60;
/** A cap on requests for very long videos: about three hours. */
const MAX_CHUNKS = 30;

export function buildLines(segments: TranscriptSegmentData[]): TranscriptLine[] {
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const lines: TranscriptLine[] = [];
  for (const seg of sorted) {
    const text = seg.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const last = lines[lines.length - 1];
    if (last && last.end - last.start < MIN_LINE_SEC && last.speaker === seg.speaker) {
      last.end = seg.end;
      last.text = `${last.text} ${text}`;
      last.segmentIndices.push(seg.index);
      continue;
    }
    lines.push({ id: lines.length, start: seg.start, end: seg.end, text, speaker: seg.speaker, segmentIndices: [seg.index] });
  }
  return lines;
}

export function chunkLines(lines: TranscriptLine[], chunkSec = CHUNK_SEC, overlapSec = OVERLAP_SEC): TranscriptLine[][] {
  if (!lines.length) return [];
  const total = lines[lines.length - 1].end;
  // Long videos get proportionally larger chunks rather than unbounded requests.
  const size = Math.max(chunkSec, total / MAX_CHUNKS + overlapSec);
  const chunks: TranscriptLine[][] = [];
  for (let from = lines[0].start; from < total; from += size - overlapSec) {
    const chunk = lines.filter((l) => l.end > from && l.start < from + size);
    if (chunk.length) chunks.push(chunk);
    if (from + size >= total) break;
  }
  return chunks;
}

function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const FOCUS_HINT: Partial<Record<ContentFocus, string>> = {
  podcast: 'It is a podcast: favour complete stories, strong opinions and answers that stand alone.',
  interview: 'It is an interview: keep a question together with its answer.',
  gameplay: 'It is gameplay: favour reactions, clutch moments and funny lines.',
  education: 'It is educational: favour one complete explanation or insight per clip.',
  motivation: 'It is motivational: favour a strong opening line and a line that lands at the end.',
  product: 'It is about a product: favour one clear claim or demonstration per clip.',
  vlog: 'It is a vlog: favour moments, reactions and little stories.',
};

export function discoverySystemPrompt(opts: { minSec: number; maxSec: number; perChunk: number; focus: ContentFocus }): string {
  return `You are an expert short-form video editor. You read a transcript excerpt and pick the moments that would work best as standalone vertical clips (TikTok, Reels, Shorts).

${STRANGER_TEST}

${OPENING_TEST}

A good clip:
- opens on a hook: a bold claim, a question, a surprise, a strong emotion — not on filler like "so", "yeah", "anyway";
- makes sense with nothing before it: no "as I said", no pronouns pointing at things the viewer never saw;
- ends when the point lands: a punchline, a conclusion, a reveal — not mid-sentence;
- is between ${opts.minSec} and ${opts.maxSec} seconds long.

Each line is "L<id> [m:ss–m:ss] text". Refer to lines only by their id.
Pick up to ${opts.perChunk} moments, best first. The clip will open exactly on hookLine, so choose it with care. Pick fewer, or none, if the excerpt has nothing strong — never pad.
For each: startLine and endLine (inclusive), hookLine (the line the clip should open on if it is better than startLine, else the same as startLine), the kind of ideal moment it is (see below) — frame it the way that kind needs — a short title in the transcript's language, a one-sentence reason saying what makes it land, the answers (anyone, halfway, clear), and scores 0-10 for hook, payoff, standalone and emotion.
${FOCUS_HINT[opts.focus] ?? ''}

${CHAMPION_MOMENTS}

${playbookPrompt()}

Reply with JSON only: {"clips":[{"startLine":0,"endLine":0,"hookLine":0,"kind":"<one of: ${MOMENT_KINDS.join(', ')}>","title":"","reason":"","anyone":0,"halfway":0,"clear":0,"hook":0,"payoff":0,"standalone":0,"emotion":0}]}`;
}

export function discoveryUserPrompt(chunk: TranscriptLine[], context: { language: string; totalSec: number }): string {
  const from = chunk[0].start;
  const to = chunk[chunk.length - 1].end;
  const header = `Language: ${context.language === 'auto' ? 'same as the transcript' : context.language}. Excerpt ${clock(from)}–${clock(to)} of a ${clock(context.totalSec)} video.`;
  const body = chunk
    .map((l) => `L${l.id} [${clock(l.start)}–${clock(l.end)}]${l.speaker ? ` (${l.speaker})` : ''} ${l.text.slice(0, 600)}`)
    .join('\n');
  return `${header}\n\n${body}`;
}

/** JSON schema for providers that can constrain decoding to it (Ollama). */
export const DISCOVERY_SCHEMA = {
  type: 'object',
  properties: {
    clips: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          startLine: { type: 'integer' },
          endLine: { type: 'integer' },
          hookLine: { type: 'integer' },
          kind: { type: 'string', enum: [...MOMENT_KINDS] },
          title: { type: 'string' },
          reason: { type: 'string' },
          ...STRANGER_PROPS,
          hook: { type: 'number' },
          payoff: { type: 'number' },
          standalone: { type: 'number' },
          emotion: { type: 'number' },
        },
        required: ['startLine', 'endLine', 'title', 'anyone', 'halfway', 'clear', 'hook', 'payoff', 'standalone', 'emotion'],
      },
    },
  },
  required: ['clips'],
} as const;

function lineId(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  // Models sometimes echo the label back: "L14".
  if (typeof v === 'string') {
    const m = /^\s*L?(\d+)\s*$/i.exec(v);
    if (m) return Number(m[1]);
  }
  return null;
}

const mark = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v > 10 ? v / 10 : v, 0, 10) : 5);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * Read a reply, keeping only proposals that point at lines in this chunk.
 * Anything malformed is dropped rather than guessed at.
 */
export function parseProposals(raw: string, chunk: TranscriptLine[]): ClipProposal[] {
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first < 0 || last <= first) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw.slice(first, last + 1));
  } catch {
    return [];
  }
  const list = Array.isArray(data) ? data : (data as { clips?: unknown })?.clips;
  if (!Array.isArray(list)) return [];

  const ids = new Set(chunk.map((l) => l.id));
  const firstId = chunk[0]?.id ?? 0;
  const lastId = chunk[chunk.length - 1]?.id ?? 0;
  // A model near the edge of an excerpt often says "to six lines after" when
  // only four remain; it means "to the end". A few lines over is pulled back
  // to the edge. Far outside is not a near miss, and is dropped.
  const SLACK = 5;
  const toEdge = (id: number | null) =>
    id === null ? null : id > lastId && id - lastId <= SLACK ? lastId : id < firstId && firstId - id <= SLACK ? firstId : id;
  const out: ClipProposal[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    let startLine = toEdge(lineId(r.startLine ?? r.start_line ?? r.start));
    let endLine = toEdge(lineId(r.endLine ?? r.end_line ?? r.end));
    if (startLine === null || endLine === null || !ids.has(startLine) || !ids.has(endLine)) continue;
    if (endLine < startLine) [startLine, endLine] = [endLine, startLine];
    // Two noes: a clip for people who already follow the show, and no one else.
    const stranger = readStranger(r);
    if (strangerFails(stranger) === 2) continue;
    const hook = lineId(r.hookLine ?? r.hook_line);
    out.push({
      startLine,
      endLine,
      hookLine: hook !== null && hook > startLine && hook <= endLine && ids.has(hook) ? hook : null,
      title: text(r.title, 120),
      reason: text(r.reason, 300),
      scores: { hook: mark(r.hook), payoff: mark(r.payoff), standalone: mark(r.standalone), emotion: mark(r.emotion) },
      stranger,
      kind: isMomentKind(r.kind) ? r.kind : null,
    });
  }
  return out;
}

/**
 * Turn a proposal into a window that respects the duration bounds.
 *
 * The clip opens on the hook line when the model named one — that is what it
 * was asked for: the line the clip should open on. The model is told the
 * bounds but does not count seconds well, so the span is then fitted: grown
 * forward line by line if it is too short (the point usually continues),
 * back towards the model's own start if forward runs out, and trimmed from
 * the end if it is too long.
 */
export function fitProposal(
  p: ClipProposal,
  lines: TranscriptLine[],
  bounds: { minSec: number; maxSec: number },
): { startLine: number; endLine: number } | null {
  const byId = new Map(lines.map((l) => [l.id, l]));
  let s = p.hookLine ?? p.startLine;
  let e = p.endLine;
  const dur = (a = s, b = e) => byId.get(b)!.end - byId.get(a)!.start;

  while (dur() > bounds.maxSec && e > s) e--;
  while (dur() < bounds.minSec && byId.has(e + 1) && dur(s, e + 1) <= bounds.maxSec) e++;
  // Out of transcript ahead: give back the lines before the hook, the model's
  // own start first, then whatever precedes it.
  while (dur() < bounds.minSec && byId.has(s - 1) && dur(s - 1, e) <= bounds.maxSec) s--;

  const d = dur();
  // Allow a little slack under the minimum rather than throw away a strong
  // moment for being a second short; never exceed the maximum.
  if (d > bounds.maxSec || d < bounds.minSec * 0.8) return null;
  return { startLine: s, endLine: e };
}

/** The model's marks as score-factor hints, 0-1. */
function toHints(s: ClipProposal['scores'], stranger?: StrangerMarks): Partial<Record<ScoreFactor, number>> {
  // It cannot hold to the end more people than stay for half of it.
  const half = (stranger?.halfway ?? 10) / 10;
  return {
    hook: openingHook(s.hook / 10, stranger),
    payoff: s.payoff / 10,
    selfContained: s.standalone / 10,
    context: s.standalone / 10,
    emotion: s.emotion / 10,
    retention: Math.min((s.hook + s.payoff) / 20, half),
  };
}

export function proposalsToWindows(
  proposals: ClipProposal[],
  lines: TranscriptLine[],
  bounds: { minSec: number; maxSec: number; videoDurationSec: number },
): AiWindow[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const out: AiWindow[] = [];
  const seen = new Set<string>();
  for (const p of proposals) {
    const fit = fitProposal(p, lines, bounds);
    if (!fit) continue;
    const key = `${fit.startLine}:${fit.endLine}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const span = lines.filter((l) => l.id >= fit.startLine && l.id <= fit.endLine);
    const speakers = new Set(span.map((l) => l.speaker).filter(Boolean));
    out.push({
      start: round(byId.get(fit.startLine)!.start, 3),
      end: round(Math.min(byId.get(fit.endLine)!.end, bounds.videoDurationSec), 3),
      segmentIndices: span.flatMap((l) => l.segmentIndices),
      text: span.map((l) => l.text).join(' '),
      sceneAlignmentSec: Infinity,
      speakerCount: speakers.size || 1,
      source: 'ai',
      ai: { title: p.title, reason: p.reason, hints: toHints(p.scores, p.stranger), kind: p.kind ?? null },
    });
  }
  return out;
}

/**
 * How much transcript one request reads, by how much the model can hold. A
 * model that sees half an hour at once judges what stands alone far better
 * than one reading seven minutes, and proposes fewer duplicates across
 * chunk edges.
 */
export function discoveryPlan(contextTokens: number): { chunkSec: number; overlapSec: number; perChunk: number; maxTokens: number } {
  if (contextTokens >= 500_000) return { chunkSec: 30 * 60, overlapSec: 90, perChunk: 12, maxTokens: 4000 };
  if (contextTokens >= 100_000) return { chunkSec: 15 * 60, overlapSec: 75, perChunk: 7, maxTokens: 2500 };
  return { chunkSec: CHUNK_SEC, overlapSec: OVERLAP_SEC, perChunk: 4, maxTokens: 1500 };
}

export interface DiscoveryResult {
  windows: AiWindow[];
  chunks: number;
  failedChunks: number;
  firstError: string | null;
}

/**
 * Run discovery over the whole transcript. One failed chunk costs that
 * chunk's proposals, not the run; the caller decides what to do if every
 * chunk failed.
 */
export async function discoverClips(
  provider: AIProvider,
  segments: TranscriptSegmentData[],
  opts: {
    minSec: number;
    maxSec: number;
    videoDurationSec: number;
    language: string;
    focus: ContentFocus;
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
    /** Requests in flight at once. Local models want 1; hosted APIs take more. */
    concurrency?: number;
    /** The brief and the user's preferences, shared by every chunk. */
    context?: string;
  },
): Promise<DiscoveryResult> {
  const lines = buildLines(segments);
  const plan = discoveryPlan(provider.contextTokens());
  const chunks = chunkLines(lines, plan.chunkSec, plan.overlapSec);
  const system = discoverySystemPrompt({ minSec: opts.minSec, maxSec: opts.maxSec, perChunk: plan.perChunk, focus: opts.focus });
  const windows: AiWindow[] = [];
  let failed = 0;
  let firstError: string | null = null;
  let done = 0;

  const run = async (chunk: TranscriptLine[]) => {
    if (opts.signal?.aborted) return;
    try {
      const raw = await provider.completeJson({
        system,
        user: discoveryUserPrompt(chunk, { language: opts.language, totalSec: opts.videoDurationSec }),
        schema: DISCOVERY_SCHEMA,
        context: opts.context,
        maxTokens: plan.maxTokens,
        temperature: 0.3,
      });
      windows.push(...proposalsToWindows(parseProposals(raw, chunk), lines, {
        minSec: opts.minSec,
        maxSec: opts.maxSec,
        videoDurationSec: opts.videoDurationSec,
      }));
    } catch (err) {
      failed++;
      firstError ??= err instanceof ProviderError ? `${err.message} (${err.code})` : (err as Error).message;
      // Not worth asking twenty more times for something that is not there.
      if (err instanceof ProviderError && !err.retryable) throw err;
    } finally {
      done++;
      opts.onProgress?.(done / chunks.length);
    }
  };

  const queue = [...chunks];
  const workers = Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 1, queue.length)) }, async () => {
    while (queue.length) await run(queue.shift()!);
  });
  try {
    await Promise.all(workers);
  } catch (err) {
    return { windows, chunks: chunks.length, failedChunks: chunks.length, firstError: firstError ?? (err as Error).message };
  }

  windows.sort((a, b) => a.start - b.start);
  return { windows, chunks: chunks.length, failedChunks: failed, firstError };
}
