/** "Would my mother watch it?" and "would a stranger stay for half?": asked everywhere, and a no costs the clip. */
import { describe, expect, it } from 'vitest';
import { CHAMPION_TITLES } from '@/ai/champions';
import { discoverySystemPrompt, parseProposals, proposalsToWindows, type TranscriptLine } from '@/ai/discovery';
import { ANALYZE_SYSTEM_PROMPT, parseAnalyzeResponse } from '@/ai/providers/prompts';
import { ANALYZE_SCHEMA } from '@/ai/providers/schema';
import { rankSystemPrompt } from '@/ai/rank';
import { OPENING_TEST, STRANGER_TEST, STRANGER_TITLE, readStranger, strangerCap, strangerFactor, strangerFails } from '@/ai/stranger';
import { judgeSystemPrompt, parseVerdict } from '@/ai/stream-judge';
import { trimShowTalk } from '@/ai/edges';
import { startsAbruptly } from '@/ai/linguistics';
import { EDITING_GUIDE, firstSeconds } from '@/services/mcp';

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
    expect(strangerFactor({ anyone: 1, halfway: 1, clear: null })).toBeLessThan(strangerFactor({ anyone: 1, halfway: 9, clear: null }));
    expect(strangerCap({ anyone: 1, halfway: 1, clear: null })).toBeLessThan(0.45);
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
    const out = parseAnalyzeResponse('{"segments":[{"id":"c0","anyone":3,"halfway":7,"clear":2,"factors":{"hook":0.9}}]}', { segments: [{ id: 'c0', start: 0, end: 20, text: 'a' }], language: 'pt', focus: 'auto' }, 'x');
    expect(out[0]!.stranger).toEqual({ anyone: 3, halfway: 7, clear: 2 });
    expect(JSON.stringify(ANALYZE_SCHEMA(true))).toContain('halfway');
  });
});

describe('the first five seconds', () => {
  it('are asked about wherever a clip is chosen or scored', () => {
    const o = { minSec: 15, maxSec: 45 };
    for (const p of [discoverySystemPrompt({ ...o, perChunk: 4, focus: 'auto' }), judgeSystemPrompt({ ...o, mode: 'shorts' }), ANALYZE_SYSTEM_PROMPT(['hook'], true)]) expect(p).toContain(OPENING_TEST);
    expect(judgeSystemPrompt({ ...o, mode: 'long' })).not.toContain(OPENING_TEST);
    expect(EDITING_GUIDE).toContain('first_5_seconds');
  });

  it('take the hook down when nobody would understand them, without dropping the clip', () => {
    const [p] = parseProposals('{"clips":[{"startLine":0,"endLine":4,"title":"x","anyone":9,"halfway":9,"clear":2,"hook":9,"payoff":9,"standalone":9,"emotion":5}]}', lines);
    const [w] = proposalsToWindows([p!], lines, { minSec: 10, maxSec: 45, videoDurationSec: 50 });
    expect(w!.ai.hints.hook).toBeCloseTo(0.35);
    const out = parseAnalyzeResponse('{"segments":[{"id":"c0","clear":2,"factors":{"hook":0.9}}]}', { segments: [{ id: 'c0', start: 0, end: 20, text: 'a' }], language: 'pt', focus: 'auto' }, 'x');
    expect(out[0]!.factors!.hook).toBeCloseTo(0.35);
    expect(strangerCap({ anyone: 9, halfway: 9, clear: 2 })).toBeCloseTo(0.84);
  });

  it('never open on the rest of an earlier sentence', () => {
    const say = (...t: string[]) => t.map((text, i) => ({ start: i * 3, end: i * 3 + 3, text }));
    const l = say('Tem cartões que são muito', 'bacanas.', 'Eu nem tenho cartão de débito.', 'Se tomar um golpe, o dinheiro é seu.', 'No crédito o banco devolve.', 'É muito mais simples.');
    expect(trimShowTalk({ start: 3, end: 18 }, l, 8).start).toBe(6);
    // A pronoun looks like a fresh start; the unfinished line before it says otherwise.
    const m = say('Foi aí que', 'ele chegou com o padre.', 'O casal foi expulso do altar.', 'Ela estava de branco.', 'Ninguém acreditou.');
    expect(trimShowTalk({ start: 3, end: 15 }, m, 6).start).toBe(6);
    expect(startsAbruptly('ótimo.')).toBe(true);
    expect(startsAbruptly('você já viu isso?')).toBe(false);
  });

  it('are read back to whoever cuts the clip', () => {
    const cues = [{ start: 10, text: 'O eletricista cobrou', words: [{ w: 'O', s: 10 }, { w: 'eletricista', s: 10.3 }, { w: 'cobrou', s: 15.2 }] }, { start: 16, text: 'tarde' }];
    expect(firstSeconds(cues, 10)).toBe('O eletricista');
    expect(firstSeconds([{ start: 10, text: 'sem tempo' }, { start: 15, text: 'fora' }], 10)).toBe('sem tempo');
  });
});
