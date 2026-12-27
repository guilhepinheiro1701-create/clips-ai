/**
 * A second, comparative look at the best candidates.
 *
 * Every other AI call grades one clip at a time, and a model grading in
 * isolation drifts: the fifth "8/10" of a run means less than the first, and
 * a dull video gets the same high marks as a great one. Putting the finalists
 * side by side and asking for an *order* is a judgement models make far more
 * consistently — it is how a human editor picks, too. The order is blended
 * into the score, not substituted for it: the signals that found the clips
 * still anchor the result, and a failed call changes nothing.
 */
import type { AIProvider } from './providers/types';
import { extractJson } from './providers/prompts';
import { CHAMPION_MOMENTS } from './champions';
import { STRANGER_TEST } from './stranger';
import { playbookPrompt } from './moment-kinds';
import { clamp, round } from '@/lib/utils';
import type { ClipCandidate } from '@/types';

export const RANK_LIMIT = 12;
/** How much of the final score the AI's order decides. */
export const RANK_WEIGHT = 0.25;

export interface RankItem {
  id: string;
  title: string;
  /** Transcript, or what stands for it; trimmed to fit a small model's context. */
  text: string;
  durationSec: number;
  /** One line of extra evidence, e.g. what chat did. */
  context?: string | null;
}

export type RankMode = 'video' | 'shorts' | 'long';

export const RANK_SCHEMA = {
  type: 'object',
  properties: {
    order: { type: 'array', items: { type: 'string' } },
  },
  required: ['order'],
};

export function rankSystemPrompt(mode: RankMode): string {
  const target =
    mode === 'long'
      ? 'standalone long-form YouTube videos cut from a live stream'
      : mode === 'shorts'
        ? 'vertical short clips (TikTok, YouTube Shorts, Reels) cut from a live stream'
        : 'vertical short clips (TikTok, YouTube Shorts, Reels) cut from one video';
  return `You are the editor choosing which ${target} to publish first. You get the finalists side by side. Compare them against each other and order them from the one most likely to hold a stranger's attention and get shared, to the least.

Judge the content, not the writing of the title: does it open strong, does it make sense without the rest of the video, is there a payoff (a punchline, a reveal, a play, a strong opinion)? A clip that is clearly one of the ideal kinds below, framed the way that kind needs, beats one where "something happened". Prefer variety over two clips of the same thing.

${mode === 'long' ? '' : `${STRANGER_TEST}\nHere, do not write the marks: a clip that passes both comes before any that fails one. Between two that pass, the one whose first 5 seconds (12 to 15 words) say what it is about and make one want the next sentence comes first.\n\n${CHAMPION_MOMENTS}\n\n`}${playbookPrompt()}

Reply with JSON only: {"order":["<id>", ...]} listing every id exactly once.`;
}

export function rankUserPrompt(items: RankItem[]): string {
  return items
    .map((item) =>
      [
        `[${item.id}] "${item.title}" (${Math.round(item.durationSec)}s)`,
        item.context ? `  evidence: ${item.context}` : null,
        `  ${item.text.replace(/\s+/g, ' ').trim().slice(0, 600)}`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');
}

/**
 * The model's order as a 0-1 standing per id (1 = first). Ids the model left
 * out keep their place after the ones it ranked; ids it invented are ignored.
 * Returns null for a reply that ranks fewer than half of the items — that is
 * not an opinion about them.
 */
export function parseRanking(raw: string, ids: string[]): Map<string, number> | null {
  let data: unknown;
  try {
    data = extractJson(raw);
  } catch {
    return null;
  }
  const order = (data as { order?: unknown })?.order;
  if (!Array.isArray(order)) return null;
  const known = new Set(ids);
  const seen: string[] = [];
  for (const raw of order) {
    const id = typeof raw === 'string' ? raw.replace(/^\[|\]$/g, '').trim() : typeof raw === 'number' ? String(raw) : '';
    if (known.has(id) && !seen.includes(id)) seen.push(id);
  }
  if (seen.length < Math.ceil(ids.length / 2)) return null;
  const full = [...seen, ...ids.filter((id) => !seen.includes(id))];
  const last = Math.max(1, full.length - 1);
  return new Map(full.map((id, i) => [id, round(1 - i / last, 4)]));
}

export async function rankWithAI(
  provider: AIProvider,
  items: RankItem[],
  opts: { mode: RankMode; signal?: AbortSignal; context?: string },
): Promise<Map<string, number> | null> {
  if (provider.id === 'heuristic' || items.length < 3 || opts.signal?.aborted) return null;
  const raw = await provider.completeJson({
    system: rankSystemPrompt(opts.mode),
    user: rankUserPrompt(items),
    schema: RANK_SCHEMA,
    context: opts.context,
    maxTokens: 400,
    temperature: 0.1,
  });
  return parseRanking(raw, items.map((i) => i.id));
}

/**
 * Blend standings into the candidates' scores. The standing is mapped onto
 * the same 20-99 display range as the score, and the clip the model put first
 * says so in its highlights.
 */
export function applyRanking<T extends Pick<ClipCandidate, 'score'>>(
  candidates: T[],
  standings: Map<T, number>,
  weight = RANK_WEIGHT,
): T[] {
  return candidates.map((c) => {
    const standing = standings.get(c);
    if (standing === undefined) return c;
    const total = round(clamp(c.score.total * (1 - weight) + (20 + standing * 79) * weight, 0, 99), 1);
    const highlights = standing === 1 ? ['Top AI pick', ...c.score.highlights.filter((h) => h !== 'Top AI pick')].slice(0, 4) : c.score.highlights;
    return { ...c, score: { ...c.score, total, highlights } };
  });
}
