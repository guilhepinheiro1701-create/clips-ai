/**
 * Measuring (time breakdown, AI meter, quality scoreboard) and the cheaper
 * AI round trip (VAD, judge-only scoring, titles for the picks).
 */
import { describe, expect, it } from 'vitest';
import { describeTiming, formatDuration, jobTiming } from '@/services/timing';
import { meteredProvider, meterTokens, newAiMeter, withAiMeter } from '@/ai/meter';
import { computeScoreboard, type FeedbackRow } from '@/ai/scoreboard';
import { readWhisperFeatures } from '@/ai/providers/transcription-local';
import { ANALYZE_SCHEMA } from '@/ai/providers/schema';
import { ANALYZE_SYSTEM_PROMPT, LLM_JUDGED_FACTORS } from '@/ai/providers/prompts';
import { parseTitles, titlesUserPrompt, writeTitles } from '@/ai/titles';
import type { AIProvider, JsonCompletionRequest } from '@/ai/providers/types';

const at = (min: number) => new Date(Date.UTC(2026, 9, 17, 1, 0) + min * 60_000);

function fakeProvider(reply: (req: JsonCompletionRequest) => string | Promise<string>): AIProvider & { seen: JsonCompletionRequest[] } {
  const seen: JsonCompletionRequest[] = [];
  return {
    id: 'fake',
    label: 'Fake',
    seen,
    isConfigured: () => true,
    contextTokens: () => 16_384,
    supportsVision: async () => false,
    analyzeSegments: async () => [],
    generateMetadata: async () => ({ title: '', description: '', hook: '', hashtags: [], keywords: [] }),
    completeJson: async (req) => {
      seen.push(req);
      return reply(req);
    },
  };
}

describe('where the time went', () => {
  it('lists the biggest steps, marks the ones that ran alongside another, and adds the AI', () => {
    const t = jobTiming(
      [
        { key: 'audio', label: 'Audio extraction', startedAt: at(0), finishedAt: at(0.1) },
        { key: 'transcribe', label: 'Transcription', startedAt: at(0.1), finishedAt: at(16.1) },
        { key: 'preview', label: 'Preview proxy', startedAt: at(0.1), finishedAt: at(3.6) },
        { key: 'analyze', label: 'Content analysis', startedAt: at(17), finishedAt: at(29) },
        { key: 'clips', label: 'Clip generation', startedAt: null, finishedAt: null },
      ],
      { calls: 9, failed: 1, ms: 11 * 60_000, promptTokens: 30_000, outputTokens: 6000, outputMs: 150_000, open: 0 },
      30 * 60_000,
    );
    expect(t.steps.map((s) => s.key)).toEqual(['transcribe', 'analyze', 'preview', 'audio']);
    expect(t.steps.find((s) => s.key === 'preview')!.overlapped).toBe(true);
    expect(t.steps.find((s) => s.key === 'analyze')!.overlapped).toBe(false);
    expect(t.ai).toEqual({ calls: 9, failed: 1, ms: 660_000, tokensPerSec: 40 });
    expect(describeTiming(t)).toBe(
      'Where the time went (30m 00s in all): transcription 16m 00s (in parallel), content analysis 12m 00s, preview proxy 3m 30s (in parallel), audio extraction 6s. AI: 9 calls (1 failed), 11m 00s, 40 tokens/s.',
    );
    expect(formatDuration(3_725_000)).toBe('1h 02m');
  });

  it('counts every AI call made inside a job, and only that job', async () => {
    const meter = newAiMeter();
    const other = newAiMeter();
    const p = meteredProvider(fakeProvider(async () => {
      meterTokens(100, 50, 1000);
      return '{}';
    }));
    await withAiMeter(meter, async () => {
      await p.completeJson({ system: 's', user: 'u', maxTokens: 10 });
      await p.completeJson({ system: 's', user: 'u', maxTokens: 10 });
    });
    await withAiMeter(other, () => p.completeJson({ system: 's', user: 'u', maxTokens: 10 }));
    await p.completeJson({ system: 's', user: 'u', maxTokens: 10 }); // outside any job: not counted
    expect(meter).toMatchObject({ calls: 2, failed: 0, promptTokens: 200, outputTokens: 100, outputMs: 2000 });
    expect(other.calls).toBe(1);
  });
});

describe('the quality scoreboard', () => {
  it('measures kept share, the ranking of the top five, and how far edges move', () => {
    const row = (kind: string, rank: number | null, month = 9, family = 'shorts', d: [number, number] | null = null): FeedbackRow => ({
      kind,
      family,
      rank,
      startDelta: d ? d[0] : null,
      endDelta: d ? d[1] : null,
      createdAt: new Date(Date.UTC(2026, month, 5)),
    });
    const board = computeScoreboard([
      row('kept', 0), row('kept', 1), row('rejected', 2), row('rejected', 8), row('kept', 9),
      row('trimmed', 0, 9, 'shorts', [-2, 4]), row('trimmed', 3, 9, 'shorts', [0, 1]),
      row('kept', 0, 8, 'video'), row('rejected', 1, 8, 'video'),
    ]);
    expect(board.overall).toMatchObject({ kept: 4, rejected: 3, trimmed: 2, hitRate: 0.571 });
    // Top five: kept 0,1 (shorts) + 0 (video), rejected 2 (shorts) + 1 (video) → 3/5.
    expect(board.overall.topHitRate).toBe(0.6);
    // Moves of 3 s and 0.5 s: the lower median.
    expect(board.overall.edgeShiftSec).toBe(0.5);
    expect(board.byFamily.video).toMatchObject({ kept: 1, rejected: 1, hitRate: 0.5 });
    expect(board.byMonth.map((m) => m.period)).toEqual(['2026-09', '2026-10']);
    expect(computeScoreboard([]).overall).toMatchObject({ hitRate: null, topHitRate: null, edgeShiftSec: null });
  });
});

describe('whisper.cpp VAD', () => {
  it('is used only by a build that has --vad and --vad-model', () => {
    expect(readWhisperFeatures('  --vad                [false  ] enable Voice Activity Detection (VAD)\n  -vm FNAME, --vad-model FNAME [] VAD model path')).toMatchObject({ vad: true });
    expect(readWhisperFeatures('  -fa, --flash-attn [false] flash attention')).toEqual({ flashFlag: true, vad: false });
  });
});

describe('judging without writing titles', () => {
  it('asks only for the answers of a stranger, kind, factors and a reason', () => {
    const props = ANALYZE_SCHEMA(true).properties.segments.items.properties as Record<string, unknown>;
    expect(Object.keys(props).sort()).toEqual(['anyone', 'clear', 'factors', 'halfway', 'id', 'kind', 'reason']);
    expect(Object.keys(ANALYZE_SCHEMA().properties.segments.items.properties)).toContain('title');
    const prompt = ANALYZE_SYSTEM_PROMPT(LLM_JUDGED_FACTORS, true);
    expect(prompt).toContain('Do not write titles');
    expect(prompt).not.toContain('"title"');
  });

  it('writes titles for the picks in one call, ignoring invented ids', async () => {
    const provider = fakeProvider(() =>
      JSON.stringify({
        clips: [
          { id: 'p0', title: 'Ele errou o pulo NO ÚLTIMO SEGUNDO', hook: 'Faltou 1 pixel', description: 'O streamer perde tudo.', hashtags: ['gaming', '#fail'] },
          { id: 'p9', title: 'invented' },
          { id: '[p1]', title: 'A história do tio no churrasco', hashtags: [] },
        ],
      }),
    );
    const out = await writeTitles(provider, [{ id: 'p0', text: 'pula pula ah não', kind: 'a fail' }, { id: 'p1', text: 'então meu tio...' }], { context: 'BRIEF' });
    expect(out.get('p0')).toEqual({ title: 'Ele errou o pulo NO ÚLTIMO SEGUNDO', hook: 'Faltou 1 pixel', description: 'O streamer perde tudo.', hashtags: ['#gaming', '#fail'] });
    expect(out.get('p1')!.title).toBe('A história do tio no churrasco');
    expect(out.has('p9')).toBe(false);
    expect(provider.seen[0].context).toBe('BRIEF');
    expect(provider.seen[0].maxTokens).toBe(540);
    expect(titlesUserPrompt([{ id: 'p0', text: 'a  b', kind: 'a fail' }])).toBe('[p0] (a fail)\na b');
    expect(parseTitles('not json', ['p0']).size).toBe(0);
  });
});
