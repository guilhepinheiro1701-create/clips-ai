/**
 * Titles for the clips that were actually picked, written in one call.
 *
 * The judge used to write a title, hook, description and tags for every one
 * of eighteen candidates — most of which are then dropped. Output is what a
 * local model is slowest at, so judging now asks for scores only, and this
 * writes metadata for the eight or so finalists: about half the tokens, and
 * the model's attention on the clips that ship rather than spread thin.
 */
import { CHAMPION_POSTS, CHAMPION_TITLES } from './champions';
import { extractJson } from './providers/prompts';
import type { AIProvider } from './providers/types';

export interface TitleItem {
  id: string;
  text: string;
  /** "a funny moment", "a clutch play": the kind the judge named, if any. */
  kind?: string | null;
}

export interface WrittenTitle {
  title: string;
  hook: string;
  description: string;
  hashtags: string[];
}

export const TITLES_SCHEMA = {
  type: 'object',
  properties: {
    clips: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          hook: { type: 'string' },
          description: { type: 'string' },
          hashtags: { type: 'array', items: { type: 'string' } },
        },
        required: ['id', 'title'],
      },
    },
  },
  required: ['clips'],
};

export function titlesSystemPrompt(): string {
  return `You write the titles for short vertical clips (TikTok, YouTube Shorts, Reels) that an editor has already chosen. For each clip you get its transcript and what kind of moment it is.

For every clip write, in the language of its transcript:
- title: what makes a stranger stop scrolling, max 12 words, written as a headline (see below). It stays on screen for the whole clip. Specific to this clip (a name, a number, the actual thing said or done) — never generic ("Incredible moment!"), never a lie about what happens. A complete thought that stands without the video: never the first words of the transcript copied, never a sentence cut in the middle.
- hook: the first line of on-screen text, max 12 words, that makes the first second land.
- description: one short line, as in the posts below.
- hashtags: 2 to 5, as in the posts below.

${CHAMPION_TITLES}

${CHAMPION_POSTS}

Each clip must read differently from the others. Reply with JSON only: {"clips":[{"id":"<id>","title":"...","hook":"...","description":"...","hashtags":["#..."]}]}`;
}

export function titlesUserPrompt(items: TitleItem[]): string {
  return items
    .map((i) => [`[${i.id}]${i.kind ? ` (${i.kind})` : ''}`, i.text.replace(/\s+/g, ' ').trim().slice(0, 1500)].join('\n'))
    .join('\n\n');
}

/** Damaged letters, or a sentence cut before its end: the clip keeps the title it had. */
export const isBrokenTitle = (title: string) =>
  title.includes('\uFFFD') || /(?:\s(?:de|da|do|que|e|ou|em|com|por|para|pra|um|uma|the|of|and|to|a|o)|[,:;-])$/i.test(title);

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function parseTitles(raw: string, ids: string[]): Map<string, WrittenTitle> {
  const out = new Map<string, WrittenTitle>();
  let data: unknown;
  try {
    data = extractJson(raw);
  } catch {
    return out;
  }
  const list = (data as { clips?: unknown })?.clips;
  if (!Array.isArray(list)) return out;
  const known = new Set(ids);
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id.replace(/^\[|\]$/g, '').trim() : '';
    const title = str(r.title, 120);
    if (!known.has(id) || !title || isBrokenTitle(title) || out.has(id)) continue;
    out.set(id, {
      title,
      hook: str(r.hook, 200),
      description: str(r.description, 600),
      hashtags: Array.isArray(r.hashtags)
        ? r.hashtags
            .map((h) => str(h, 40).replace(/^#?/, '#'))
            .filter((h) => h.length > 1)
            .slice(0, 6)
        : [],
    });
  }
  return out;
}

export async function writeTitles(
  provider: AIProvider,
  items: TitleItem[],
  opts: { context?: string },
): Promise<Map<string, WrittenTitle>> {
  if (!items.length || provider.id === 'heuristic') return new Map();
  const raw = await provider.completeJson({
    system: titlesSystemPrompt(),
    user: titlesUserPrompt(items),
    context: opts.context,
    schema: TITLES_SCHEMA,
    maxTokens: Math.min(4000, 200 + items.length * 170),
    temperature: 0.6,
  });
  return parseTitles(raw, items.map((i) => i.id));
}
