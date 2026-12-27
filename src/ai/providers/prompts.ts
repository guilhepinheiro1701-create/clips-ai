/**
 * Prompts and response parsing shared by every LLM-backed provider.
 *
 * Parsing is defensive on purpose: a malformed field falls back to the
 * heuristic value rather than failing the whole pipeline run.
 */
import type { ScoreFactor } from '@/types';
import { SCORE_FACTORS } from '@/types';
import { MEASURED_FACTORS } from '../scoring';
import { clamp } from '@/lib/utils';
import { generateMetadata } from '../metadata';
import { CHAMPION_MOMENTS, CHAMPION_POSTS, CHAMPION_TITLES } from '../champions';
import { OPENING_TEST, STRANGER_TEST, openingHook, readStranger } from '../stranger';
import { MOMENT_KINDS, isMomentKind, playbookPrompt } from '../moment-kinds';
import {
  ProviderError,
  type AnalysisSegmentOutput,
  type AnalyzeRequest,
  type MetadataRequest,
  type MetadataResponse,
} from './types';

/**
 * The factors worth asking an LLM about: everything except the ones measured
 * off the audio, which it has no way to see from a transcript.
 */
export const LLM_JUDGED_FACTORS: string[] = SCORE_FACTORS.filter(
  (f) => !MEASURED_FACTORS.has(f),
);

export const ANALYZE_SYSTEM_PROMPT = (factors: string[], judgeOnly = false) => `You analyse transcript excerpts from a long-form video and judge how well each would work as a standalone short-form clip (TikTok / Reels / Shorts).

For every excerpt you receive, return a rating between 0 and 1 for each of these factors:
${factors.join(', ')}

Guidance on the factors:
- hook: how strongly the first sentence grabs attention
- clarity: how easy the excerpt is to follow with no prior context
- context: whether the excerpt supplies its own setup
- emotion: emotional charge
- surprise: counter-intuitive or unexpected content
- information: density of concrete, specific information
- storytelling: presence of narrative structure
- topicShift: whether it starts cleanly at a new topic
- speechIntensity: energy and pace of delivery
- retention: likelihood a viewer watches to the end
- payoff: whether it resolves or lands a point
- selfContained: whether it works with nothing before or after it
- cleanliness: absence of filler, stumbles and unintelligible speech
- quotable: whether one line is memorable enough to repeat or put on screen
- hotTake: whether it states a strong, contestable opinion

Use the whole scale, anchored like this (a small change in wording should not move a score much):
- hook — 0.2: opens mid-thought or on filler ("so yeah, anyway"); 0.5: a clear but ordinary first line; 0.8+: the first sentence alone makes a stranger stay. Three openings do that: a surprising fact, a bold or controversial claim, or the start of a story (also a sharp question or a name they know).
- payoff — 0.2: it trails off or the point comes after the clip ends; 0.5: it lands, mildly; 0.8+: a punchline, a reveal, a play or a line people would repeat.
- selfContained — 0.2: needs something said earlier ("like I told you", unnamed "he"); 0.5: one detail missing but followable; 0.8+: a stranger gets all of it.
- retention — 0.2: the best part is in the first seconds and then it drags; 0.5: steady; 0.8+: it builds to the end.
- An ad, a sponsor read, an intro or outro, or talk about the stream itself scores 0.2 or less on every factor: nobody shares those.
- Talk that only makes sense while seeing something the words point at ("look at this chart", "this one here") is not selfContained.

${STRANGER_TEST}

${OPENING_TEST}
Here the start is fixed: score the opening as it is; "hook" goes in the factors, 0-1.

Most excerpts are ordinary: around 0.5 is the normal score, not a failure. Keep 0.8+ for the few that clearly earn it, so the best stand out. Answer anyone, halfway and clear (0-10) for every excerpt before the factors.

${CHAMPION_MOMENTS}

${
  judgeOnly
    ? 'Also name the kind of ideal moment each excerpt is (see below) and give a one-sentence reason saying what makes it land (or not). Do not write titles or tags: only judge.'
    : 'Also name the kind of ideal moment each excerpt is (see below), write a title (max 12 words, see the titles that win), a one-line hook, a one-line description, 2 to 5 hashtags, up to 6 keywords, and a one-sentence reason saying what makes it land (or not).\n\n' + CHAMPION_TITLES + '\n\n' + CHAMPION_POSTS
}

${playbookPrompt()}

Respond with JSON only, in this exact shape:
${
  judgeOnly
    ? `{"segments":[{"id":"<id>","kind":"<one of: ${MOMENT_KINDS.join(', ')}>","anyone":0,"halfway":0,"clear":0,"factors":{"hook":0.0,...},"reason":"..."}]}`
    : `{"segments":[{"id":"<id>","kind":"<one of: ${MOMENT_KINDS.join(', ')}>","anyone":0,"halfway":0,"clear":0,"factors":{"hook":0.0,...},"title":"...","hook":"...","description":"...","hashtags":["#a"],"keywords":["a"],"reason":"..."}]}`
}`;

export const METADATA_SYSTEM_PROMPT = `You write metadata for short-form video clips. Given a transcript, produce a scroll-stopping title (max 12 words, no clickbait lies), a one-line hook, a one-line description, 2 to 5 hashtags and up to 6 keywords. Match the language of the transcript.

${CHAMPION_TITLES}

${CHAMPION_POSTS}

Respond with JSON only: {"title":"...","hook":"...","description":"...","hashtags":["#a"],"keywords":["a"]}`;

export function buildAnalyzeUserPrompt(req: AnalyzeRequest): string {
  const header = [
    `Language: ${req.language}`,
    `Content focus: ${req.focus}`,
    req.videoSummary ? `Video context:\n${req.videoSummary.slice(0, 4000)}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const body = req.segments
    .map((s) => `--- id: ${s.id} (${s.start.toFixed(1)}s → ${s.end.toFixed(1)}s)\n${s.text.slice(0, 2200)}`)
    .join('\n\n');

  return `${header}\n\nExcerpts:\n\n${body}`;
}

export function buildMetadataUserPrompt(req: MetadataRequest): string {
  const variation = req.variation
    ? `\n\nThis is regeneration #${req.variation}. Take a noticeably different angle from an obvious first attempt.`
    : '';
  const context = req.videoContext ? `\nWhat the whole video is about:\n${req.videoContext.slice(0, 3000)}\n` : '';
  return `Language: ${req.language}\nContent focus: ${req.focus}\n${context}\nTranscript:\n${req.transcript.slice(0, 6000)}${variation}`;
}

/** Pull the first balanced JSON object out of a possibly chatty reply. */
export function extractJson(raw: string): unknown {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall through to brace scanning.
  }
  const start = trimmed.indexOf('{');
  if (start === -1) throw new SyntaxError('No JSON object found in model response');
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') inString = !inString;
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return JSON.parse(trimmed.slice(start, i + 1));
    }
  }
  throw new SyntaxError('Unbalanced JSON object in model response');
}

function asStringArray(value: unknown, limit: number, prefix = ''): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => (prefix && !v.startsWith(prefix) ? `${prefix}${v.replace(/^#/, '')}` : v))
    .slice(0, limit);
  return out.length ? out : undefined;
}

function asString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim();
  return v ? v.slice(0, maxLen) : undefined;
}

export function parseAnalyzeResponse(
  raw: string,
  req: AnalyzeRequest,
  providerId: string,
): AnalysisSegmentOutput[] {
  let parsed: unknown;
  try {
    parsed = extractJson(raw);
  } catch (err) {
    throw new ProviderError(
      `Could not parse ${providerId} analysis response: ${(err as Error).message}`,
      providerId,
      'parse_error',
    );
  }

  const list = (parsed as { segments?: unknown }).segments;
  if (!Array.isArray(list)) {
    throw new ProviderError(`${providerId} response has no "segments" array`, providerId, 'parse_error');
  }

  const byId = new Map(req.segments.map((s) => [s.id, s]));
  const out: AnalysisSegmentOutput[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = typeof row.id === 'string' ? row.id : null;
    if (!id || !byId.has(id)) continue;

    let factors: Partial<Record<ScoreFactor, number>> | undefined;
    if (row.factors && typeof row.factors === 'object') {
      factors = {};
      for (const f of SCORE_FACTORS) {
        const v = (row.factors as Record<string, unknown>)[f];
        if (typeof v === 'number' && Number.isFinite(v)) {
          factors[f] = clamp(v, 0, 1);
        }
      }
      if (!Object.keys(factors).length) factors = undefined;
    }

    const stranger = readStranger(row);
    if (factors?.hook !== undefined) factors.hook = openingHook(factors.hook, stranger);
    out.push({
      id,
      factors,
      title: asString(row.title, 120),
      description: asString(row.description, 600),
      hook: asString(row.hook, 200),
      reason: asString(row.reason, 400),
      stranger,
      kind: isMomentKind(row.kind) ? row.kind : undefined,
      hashtags: asStringArray(row.hashtags, 8, '#'),
      keywords: asStringArray(row.keywords, 10),
    });
  }

  if (!out.length) {
    throw new ProviderError(`${providerId} returned no usable segments`, providerId, 'empty_response');
  }
  return out;
}

export function parseMetadataResponse(raw: string, providerId: string): MetadataResponse {
  let parsed: Record<string, unknown>;
  try {
    parsed = extractJson(raw) as Record<string, unknown>;
  } catch (err) {
    throw new ProviderError(
      `Could not parse ${providerId} metadata response: ${(err as Error).message}`,
      providerId,
      'parse_error',
    );
  }

  const title = asString(parsed.title, 120);
  if (!title) {
    throw new ProviderError(`${providerId} metadata response has no title`, providerId, 'parse_error');
  }

  return {
    title,
    hook: asString(parsed.hook, 200) ?? '',
    description: asString(parsed.description, 800) ?? '',
    hashtags: asStringArray(parsed.hashtags, 8, '#') ?? [],
    keywords: asStringArray(parsed.keywords, 10) ?? [],
  };
}

/** Merge LLM output over heuristic output, keeping heuristics for gaps. */
export function mergeMetadata(
  llm: Partial<MetadataResponse> | undefined,
  transcript: string,
  focus: MetadataRequest['focus'],
): MetadataResponse {
  const base = generateMetadata(transcript, focus);
  return {
    title: llm?.title || base.title,
    description: llm?.description || base.description,
    hook: llm?.hook || base.hook,
    hashtags: llm?.hashtags?.length ? llm.hashtags : base.hashtags,
    keywords: llm?.keywords?.length ? llm.keywords : base.keywords,
  };
}
