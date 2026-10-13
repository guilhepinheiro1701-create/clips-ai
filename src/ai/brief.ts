/**
 * The editor's brief: one read of the whole video before any clip is cut.
 *
 * Every other AI call sees a slice — a few minutes of transcript, one moment
 * of a stream, twelve finalists. A slice cannot tell who the guest is, what
 * the running joke refers to, or that the first ten minutes are a sponsor
 * read. So before discovery, the model reads the whole transcript (as much of
 * it as its context holds; a small local model gets the opening, the end and
 * an even sample of the middle) and writes down what an editor would keep
 * beside them: what this is, who speaks, the topics, the tone, the callbacks a
 * clip would need explained, and the parts not worth clipping.
 *
 * That brief then travels with every later request — discovery, grading,
 * ranking, the stream judge, titles — as shared context that providers with
 * prompt caching pay for once.
 */
import type { AIProvider } from './providers/types';
import { extractJson } from './providers/prompts';
import type { TranscriptLine } from './discovery';

export interface ContentBrief {
  summary: string;
  topics: string[];
  speakers: Array<{ id: string; role: string }>;
  tone: string;
  audience: string;
  /** Running jokes, nicknames, earlier events a clip may refer back to. */
  callbacks: string[];
  /** Parts not worth clipping: sponsor reads, intros, technical trouble. */
  skip: string[];
}

export const BRIEF_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    topics: { type: 'array', items: { type: 'string' } },
    speakers: {
      type: 'array',
      items: { type: 'object', properties: { id: { type: 'string' }, role: { type: 'string' } }, required: ['id', 'role'] },
    },
    tone: { type: 'string' },
    audience: { type: 'string' },
    callbacks: { type: 'array', items: { type: 'string' } },
    skip: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'topics', 'speakers', 'tone', 'audience', 'callbacks', 'skip'],
};

export type BriefKind = 'video' | 'stream';

export function briefSystemPrompt(kind: BriefKind): string {
  const what = kind === 'stream' ? 'the parts of a live stream that were downloaded (several stretches, in order)' : 'a long-form video';
  return `You read the transcript of ${what} and write the brief a short-form editor keeps beside them while cutting clips from it. Be concrete and brief; write in the transcript's language.

Reply with JSON only:
{"summary":"<2-4 sentences: what this is and what happens>","topics":["..."],"speakers":[{"id":"<label used in the transcript>","role":"<who they are, e.g. host, guest: a nutritionist>"}],"tone":"<e.g. comedic banter, calm explainer, heated debate>","audience":"<who watches this>","callbacks":["<a running joke, nickname or earlier event a clip might refer to, with what it means>"],"skip":["<a stretch not worth clipping and roughly when, e.g. sponsor read ~12:30>"]}

At most 6 topics, 4 callbacks and 4 skips. Leave a list empty rather than guess.`;
}

const clock = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * The transcript, cut to fit a character budget. Everything when it fits;
 * otherwise the first and last 15% in full and an even sample of the middle,
 * marked where lines were left out so the model does not read a jump as a
 * non sequitur.
 */
export function transcriptForBrief(lines: TranscriptLine[], budgetChars: number): string {
  const render = (l: TranscriptLine) => `[${clock(l.start)}]${l.speaker ? ` (${l.speaker})` : ''} ${l.text}`;
  const all = lines.map(render);
  const total = all.reduce((n, l) => n + l.length + 1, 0);
  if (total <= budgetChars) return all.join('\n');
  // The edges take at most 30% of the budget each, so the end always fits.
  const avgLine = total / Math.max(1, all.length);
  const edge = Math.max(1, Math.min(Math.floor(lines.length * 0.15), Math.floor((budgetChars * 0.3) / avgLine)));
  const head = all.slice(0, edge);
  const tail = all.slice(-edge || all.length);
  const middle = all.slice(edge, all.length - edge);
  const used = [...head, ...tail].reduce((n, l) => n + l.length + 1, 0);
  const room = Math.max(0, budgetChars - used);
  const avg = middle.reduce((n, l) => n + l.length + 1, 0) / Math.max(1, middle.length);
  const keep = Math.max(0, Math.floor(room / Math.max(1, avg)));
  const step = keep > 0 ? middle.length / keep : Infinity;
  const sampled: string[] = [];
  for (let i = 0; i < middle.length && Number.isFinite(step); i += step) sampled.push(middle[Math.floor(i)]);
  const out = [...head, '…', ...sampled, '…', ...tail].join('\n');
  return out.length > budgetChars ? out.slice(0, budgetChars) : out;
}

/** How much transcript a provider gets for the brief: most of its context, within reason. */
export function briefBudget(provider: AIProvider): number {
  // ~3 characters a token, leaving room for the instructions and the reply.
  return Math.max(8_000, Math.min(600_000, Math.floor(provider.contextTokens() * 0.6) * 3));
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const list = (v: unknown, n: number, max: number) =>
  Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : [];

export function parseBrief(raw: string): ContentBrief | null {
  let data: Record<string, unknown>;
  try {
    data = extractJson(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const summary = str(data?.summary, 900);
  if (!summary) return null;
  const speakers = Array.isArray(data.speakers)
    ? (data.speakers as unknown[])
        .map((s) => (s && typeof s === 'object' ? { id: str((s as Record<string, unknown>).id, 40), role: str((s as Record<string, unknown>).role, 120) } : null))
        .filter((s): s is { id: string; role: string } => Boolean(s?.id && s.role))
        .slice(0, 6)
    : [];
  return {
    summary,
    topics: list(data.topics, 6, 60),
    speakers,
    tone: str(data.tone, 120),
    audience: str(data.audience, 120),
    callbacks: list(data.callbacks, 4, 160),
    skip: list(data.skip, 4, 160),
  };
}

export async function buildBrief(
  provider: AIProvider,
  lines: TranscriptLine[],
  opts: { kind: BriefKind; title?: string | null; extra?: string[]; signal?: AbortSignal },
): Promise<ContentBrief | null> {
  if (provider.id === 'heuristic' || !lines.length || opts.signal?.aborted) return null;
  const header = [opts.title ? `Title: ${opts.title}` : null, ...(opts.extra ?? [])].filter(Boolean).join('\n');
  const raw = await provider.completeJson({
    system: briefSystemPrompt(opts.kind),
    user: `${header ? `${header}\n\n` : ''}Transcript:\n${transcriptForBrief(lines, briefBudget(provider))}`,
    schema: BRIEF_SCHEMA,
    maxTokens: 900,
    temperature: 0.2,
  });
  return parseBrief(raw);
}

/** The brief as the context block later requests carry. */
export function briefText(brief: ContentBrief | null, extra: Array<string | null | undefined> = []): string {
  const parts: string[] = [];
  if (brief) {
    parts.push(`Summary: ${brief.summary}`);
    if (brief.topics.length) parts.push(`Topics: ${brief.topics.join('; ')}`);
    if (brief.speakers.length) parts.push(`Speakers: ${brief.speakers.map((s) => `${s.id} = ${s.role}`).join('; ')}`);
    if (brief.tone) parts.push(`Tone: ${brief.tone}`);
    if (brief.audience) parts.push(`Audience: ${brief.audience}`);
    if (brief.callbacks.length) parts.push(`Callbacks a clip may refer to: ${brief.callbacks.join('; ')}`);
    if (brief.skip.length) parts.push(`Not worth clipping: ${brief.skip.join('; ')}`);
  }
  for (const line of extra) if (line) parts.push(line);
  return parts.length ? `CONTEXT FOR THIS WHOLE RUN\n${parts.join('\n')}` : '';
}

/** A brief read back from the database, if it still has the expected shape. */
export function parseStoredBrief(value: unknown): ContentBrief | null {
  if (!value || typeof value !== 'object') return null;
  try {
    return parseBrief(JSON.stringify(value));
  } catch {
    return null;
  }
}
