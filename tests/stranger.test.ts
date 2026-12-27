/** "Would my mother watch it?" and "would a stranger stay for half?": asked everywhere, and a no costs the clip. */
import { describe, expect, it } from 'vitest';
import { CHAMPION_TITLES } from '@/ai/champions';
import { discoverySystemPrompt, parseProposals, proposalsToWindows, type TranscriptLine } from '@/ai/discovery';
import { ANALYZE_SYSTEM_PROMPT, parseAnalyzeResponse } from '@/ai/providers/prompts';
import { ANALYZE_SCHEMA } from '@/ai/providers/schema';
import { rankSystemPrompt } from '@/ai/rank';
import { STRANGER_TEST, STRANGER_TITLE, readStranger, strangerCap, strangerFactor, strangerFails } from '@/ai/stranger';
import { judgeSystemPrompt, parseVerdict } from '@/ai/stream-judge';
import { EDITING_GUIDE } from '@/services/mcp';

const lines: TranscriptLine[] = Array.from({ length: 10 }, (_, i) => ({ id: i, start: i * 5, end: i * 5 + 5, text: `linha ${i}`, speaker: null, segmentIndices: [i] }));

describe('the two questions', () => {
  it('reach every AI that chooses a short clip, and whoever edits through the MCP', () => {
    const o = { minSec: 15, maxSec: 45 };
    for (const p of [discoverySystemPrompt({ ...o, perChunk: 4, focus: 'auto' }), judgeSystemPrompt({ ...o, mode: 'shorts' }), rankSystemPrompt('video'), ANALYZE_SYSTEM_PROMPT(['hook'], true)]) expect(p).toContain(STRANGER_TEST);
    expect(judgeSystemPrompt({ ...o, mode: 'long' })).not.toContain(STRANGER_TEST);
    expect(CHAMPION_TITLES).toContain(STRANGER_TITLE);
    expect(EDITING_GUIDE).toContain('Would my mother watch this?');
  });

  it('counts the noes, and never takes silence for one', () => {
    expect(strangerFails(readStranger({ anyone: 2, halfway: 3 }))).toBe(2);
    expect(strangerFails(readStranger({ anyone: 2, halfway: 80 }))).toBe(1);
    expect(strangerFails(readStranger({}))).toBe(0);
    expect(strangerFails(undefined)).toBe(0);
    expect(strangerFactor(readStranger({ anyone: 9, halfway: 4 }))).toBe(1);
    expect(strangerFactor({ anyone: 1, halfway: 1 })).toBeLessThan(strangerFactor({ anyone: 1, halfway: 9 }));
    expect(strangerCap({ anyone: 1, halfway: 1 })).toBeLessThan(0.45);
  });

  it('drops a proposal that fails both, and holds back retention when few would stay', () => {
    const clip = (m: object) => ({ startLine: 0, endLine: 4, title: 'x', hook: 9, payoff: 9, standalone: 9, emotion: 5, ...m });
    const read = (m: object) => parseProposals(JSON.stringify({ clips: [clip(m)] }), lines);
    expect(read({ anyone: 1, halfway: 2 })).toHaveLength(0);
    const [w] = proposalsToWindows(read({ anyone: 8, halfway: 3 }), lines, { minSec: 10, maxSec: 45, videoDurationSec: 50 });
    expect(w!.ai.hints.retention).toBeCloseTo(0.3);
    expect(read({})).toHaveLength(1);
  });

  it('caps what a stream moment for fans only can score', () => {
    const brief = { id: 'm', lines, peakLine: 3, chatSample: [], dominant: null, clipRequests: 0, category: null };
    const score = (m: object) => parseVerdict(JSON.stringify({ keep: true, score: 90, startLine: 0, endLine: 5, title: 't', reason: 'r', ...m }), brief)!.score;
    expect(score({ anyone: 8, halfway: 8 })).toBeCloseTo(0.9);
    expect(score({ anyone: 2, halfway: 8 })).toBeCloseTo(0.64);
    expect(score({ anyone: 2, halfway: 1 })).toBeLessThan(0.45);
  });

  it('comes back from the scoring pass', () => {
    const out = parseAnalyzeResponse('{"segments":[{"id":"c0","anyone":3,"halfway":7,"factors":{"hook":0.9}}]}', { segments: [{ id: 'c0', start: 0, end: 20, text: 'a' }], language: 'pt', focus: 'auto' }, 'x');
    expect(out[0]!.stranger).toEqual({ anyone: 3, halfway: 7 });
    expect(JSON.stringify(ANALYZE_SCHEMA(true))).toContain('halfway');
  });
});
