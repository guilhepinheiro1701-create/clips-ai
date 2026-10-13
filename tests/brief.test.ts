/**
 * The brief: one read of the whole video, carried as shared context by every
 * later request — sized to what the model can hold.
 */
import { describe, expect, it } from 'vitest';
import { briefBudget, briefText, buildBrief, parseBrief, parseStoredBrief, transcriptForBrief } from '@/ai/brief';
import { discoveryPlan } from '@/ai/discovery';
import { preferencePrompt } from '@/ai/taste';
import { systemBlocks } from '@/ai/providers/anthropic';
import type { AIProvider, JsonCompletionRequest } from '@/ai/providers/types';
import type { TranscriptLine } from '@/ai/discovery';

const lines: TranscriptLine[] = Array.from({ length: 400 }, (_, i) => ({
  id: i, start: i * 5, end: i * 5 + 4.5, text: `line number ${i} with a few words of speech in it`, speaker: i % 2 ? 'B' : 'A', segmentIndices: [i],
}));

const fake = (reply: string, context: number, seen: JsonCompletionRequest[] = []): AIProvider => ({
  id: 'fake', label: 'Fake', isConfigured: () => true, contextTokens: () => context, supportsVision: async () => false,
  analyzeSegments: async () => [], generateMetadata: async () => ({ title: '', description: '', hook: '', hashtags: [], keywords: [] }),
  completeJson: async (req) => (seen.push(req), reply),
});

const reply = JSON.stringify({
  summary: 'Two founders argue about remote work.', topics: ['remote work', 'hiring'],
  speakers: [{ id: 'A', role: 'host' }, { id: 'B', role: 'guest, a CTO' }], tone: 'heated debate', audience: 'startup founders',
  callbacks: ['"the Slack incident" — an outage they joke about'], skip: ['sponsor read ~12:30'],
});

describe('the brief', () => {
  it('sends everything a large model can hold, and samples for a small one', async () => {
    const big: JsonCompletionRequest[] = [];
    await buildBrief(fake(reply, 1_000_000, big), lines, { kind: 'video', title: 'Remote or not' });
    expect(big[0].user).toContain('line number 200');
    expect(big[0].user).toContain('Title: Remote or not');
    expect(big[0].schema).toBeDefined();

    const text = transcriptForBrief(lines, 6000);
    expect(text.length).toBeLessThanOrEqual(6000);
    expect(text).toContain('line number 0 ');
    expect(text).toContain('line number 399');
    expect(text).toContain('…');
    expect(briefBudget(fake('', 32_768))).toBeLessThan(briefBudget(fake('', 1_000_000)));
  });

  it('reads the reply, drops what does not fit, and renders the shared context', async () => {
    const brief = await buildBrief(fake(reply, 200_000), lines, { kind: 'stream' });
    expect(brief?.speakers).toEqual([{ id: 'A', role: 'host' }, { id: 'B', role: 'guest, a CTO' }]);
    expect(parseBrief('{"topics":["x"]}')).toBeNull();
    expect(parseStoredBrief(JSON.parse(JSON.stringify(brief)))).toEqual(brief);
    const ctx = briefText(brief, ['From their past edits: they like more setup before the moment.', null]);
    expect(ctx).toMatch(/^CONTEXT FOR THIS WHOLE RUN/);
    expect(ctx).toContain('Speakers: A = host; B = guest, a CTO');
    expect(ctx).toContain('Not worth clipping: sponsor read ~12:30');
    expect(ctx).toContain('past edits');
    expect(briefText(null)).toBe('');
  });

  it('is not attempted without a model', async () => {
    const seen: JsonCompletionRequest[] = [];
    expect(await buildBrief({ ...fake(reply, 0, seen), id: 'heuristic' }, lines, { kind: 'video' })).toBeNull();
    expect(seen).toHaveLength(0);
  });
});

describe('capacity', () => {
  it('reads more transcript per request on a model that holds more', () => {
    expect(discoveryPlan(1_000_000).chunkSec).toBe(1800);
    expect(discoveryPlan(128_000).chunkSec).toBe(900);
    expect(discoveryPlan(32_768).chunkSec).toBe(420);
    expect(discoveryPlan(1_000_000).perChunk).toBeGreaterThan(discoveryPlan(32_768).perChunk);
  });

  it('puts a cache breakpoint after the shared context', () => {
    const blocks = systemBlocks('instructions', 'CONTEXT');
    expect(blocks).toHaveLength(2);
    expect(blocks[0].cache_control).toBeUndefined();
    expect(blocks[1]).toEqual({ type: 'text', text: 'CONTEXT', cache_control: { type: 'ephemeral' } });
    expect(systemBlocks('instructions')[0].cache_control).toEqual({ type: 'ephemeral' });
  });

  it('turns what was learned into words', () => {
    const text = preferencePrompt(
      { taste: { drivers: [{ factor: 'hook', direction: 1 }, { factor: 'clarity', direction: -1 }] } as never, edges: { startOffset: -2, endOffset: 1.5, examples: 5 } },
      (f) => (f === 'hook' ? 'Opening hook' : 'Clarity'),
    );
    expect(text).toBe('From their past edits: this creator usually keeps clips with more opening hook, less clarity; they like more setup before the moment; they let the reaction play out after it.');
    expect(preferencePrompt(null, String)).toBeNull();
  });
});
