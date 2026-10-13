/**
 * The comparative pass: the finalists side by side, ordered by the model,
 * blended into — not substituted for — their scores.
 */
import { describe, expect, it } from 'vitest';
import { applyRanking, parseRanking, rankUserPrompt, rankWithAI } from '@/ai/rank';
import type { AIProvider, JsonCompletionRequest } from '@/ai/providers/types';

const ids = ['c0', 'c1', 'c2', 'c3'];

describe('parseRanking', () => {
  it('turns an order into standings from 1 (first) to 0 (last)', () => {
    const s = parseRanking('{"order":["c2","c0","c3","c1"]}', ids)!;
    expect(s.get('c2')).toBe(1);
    expect(s.get('c1')).toBe(0);
    expect(s.get('c0')).toBeCloseTo(2 / 3, 3);
  });

  it('keeps ids the model left out after the ones it ranked, and ignores invented or repeated ones', () => {
    const s = parseRanking('{"order":["[c3]","c9","c3","c1"]}', ids)!;
    expect([...s.keys()]).toEqual(['c3', 'c1', 'c0', 'c2']);
  });

  it('refuses a reply that is not an opinion about most of the list', () => {
    expect(parseRanking('{"order":["c1"]}', ids)).toBeNull();
    expect(parseRanking('the best is c1', ids)).toBeNull();
    expect(parseRanking('{"ranking":"c1"}', ids)).toBeNull();
  });
});

describe('applyRanking', () => {
  const clip = (total: number) => ({ score: { total, factors: {} as never, highlights: ['Strong hook'], weights: {} as never, version: 'v2' } });

  it('moves scores toward the model\'s order without overriding the signals', () => {
    const a = clip(80);
    const b = clip(70);
    const out = applyRanking([a, b], new Map([[a, 0], [b, 1]]));
    // b was first: 70*0.75 + 99*0.25; a last: 80*0.75 + 20*0.25.
    expect(out[1].score.total).toBeCloseTo(77.3, 1);
    expect(out[0].score.total).toBeCloseTo(65, 1);
    expect(out[1].score.highlights[0]).toBe('Top AI pick');
    expect(out[0].score.highlights).toEqual(['Strong hook']);
  });

  it('leaves clips outside the finalists untouched', () => {
    const a = clip(50);
    expect(applyRanking([a], new Map())[0]).toBe(a);
  });
});

describe('rankWithAI', () => {
  const provider = (reply: string, seen: JsonCompletionRequest[] = []): AIProvider => ({
    id: 'fake',
    label: 'Fake',
    isConfigured: () => true,
    contextTokens: () => 100_000,
    supportsVision: async () => false,
    analyzeSegments: async () => [],
    generateMetadata: async () => ({ title: '', description: '', hook: '', hashtags: [], keywords: [] }),
    completeJson: async (req) => {
      seen.push(req);
      return reply;
    },
  });
  const items = ids.map((id, i) => ({ id, title: `Clip ${i}`, text: `text ${i} `.repeat(200), durationSec: 30, context: i === 0 ? 'chat reacted with laugh' : null }));

  it('sends the finalists side by side, each trimmed, with a schema', async () => {
    const seen: JsonCompletionRequest[] = [];
    const s = await rankWithAI(provider('{"order":["c1","c0","c2","c3"]}', seen), items, { mode: 'shorts' });
    expect(s?.get('c1')).toBe(1);
    expect(seen[0].schema).toBeDefined();
    expect(seen[0].system).toContain('live stream');
    expect(seen[0].user).toContain('[c0] "Clip 0" (30s)');
    expect(seen[0].user).toContain('evidence: chat reacted with laugh');
    expect(rankUserPrompt(items).length).toBeLessThan(4 * 720);
  });

  it('does not bother with fewer than three, or without a model', async () => {
    const seen: JsonCompletionRequest[] = [];
    expect(await rankWithAI(provider('{}', seen), items.slice(0, 2), { mode: 'video' })).toBeNull();
    expect(await rankWithAI({ ...provider('{}', seen), id: 'heuristic' }, items, { mode: 'video' })).toBeNull();
    expect(seen).toHaveLength(0);
  });
});
