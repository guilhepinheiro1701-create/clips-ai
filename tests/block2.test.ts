/**
 * Block 2: the judge sees this creator's own kept and deleted clips, scores
 * on an anchored scale, and clips open on the sentence that matters.
 */
import { describe, expect, it } from 'vitest';
import { examplesPrompt, preferencePrompt } from '@/ai/taste';
import { isLeadIn, stripLeadIn } from '@/ai/linguistics';
import { skipLeadIn } from '@/ai/edges';
import { ANALYZE_SYSTEM_PROMPT, LLM_JUDGED_FACTORS } from '@/ai/providers/prompts';
import { judgeSystemPrompt } from '@/ai/stream-judge';
import { scoreCandidate } from '@/ai/scoring';
import type { TranscriptWord } from '@/types';

describe('judging like this creator', () => {
  it('shows the judge clips they kept and deleted', () => {
    const text = examplesPrompt({
      kept: [{ title: 'O tio caiu da cadeira', excerpt: 'e aí ele foi sentar e a cadeira simplesmente quebrou no meio da live, todo mundo no chat' }],
      rejected: [{ title: null, excerpt: 'então pessoal, não esqueçam de seguir o canal e ativar o sininho porque amanhã tem live' }],
    })!;
    expect(text).toContain('KEPT: "O tio caiu da cadeira"');
    expect(text).toContain('DELETED: "então pessoal');
    expect(examplesPrompt({ kept: [{ title: 'x', excerpt: 'only one example here, not enough to learn from' }], rejected: [] })).toBeNull();
    // Carried in the run's shared context with the habits.
    const pref = preferencePrompt(
      { taste: null, edges: { startOffset: 2, endOffset: 0, examples: 5 } as never, examples: { kept: [{ title: 'a', excerpt: 'kept one' }], rejected: [{ title: 'b', excerpt: 'deleted one' }] } },
      (f) => f,
    )!;
    expect(pref).toContain('they cut straight to the moment');
    expect(pref).toContain('KEPT: "a"');
  });

  it('scores on an anchored scale', () => {
    const prompt = ANALYZE_SYSTEM_PROMPT(LLM_JUDGED_FACTORS, true);
    expect(prompt).toContain('hook — 0.2');
    expect(prompt).toContain('around 0.5 is the normal score');
    expect(judgeSystemPrompt({ minSec: 20, maxSec: 60, mode: 'shorts' })).toContain('85+ a clip people would share');
    expect(judgeSystemPrompt({ minSec: 600, maxSec: 1800, mode: 'long' })).toContain('keep=false: leave title');
  });
});

describe('opening on the sentence that matters', () => {
  const words = (list: Array<[string, number, number]>): TranscriptWord[] => list.map(([w, s, e]) => ({ w, s, e }));

  it('cuts "então, tipo" off the front and keeps "mas"', () => {
    expect(isLeadIn('Então,')).toBe(true);
    expect(isLeadIn('mas')).toBe(false);
    expect(stripLeadIn('então tipo ninguém te conta isso')).toBe('Ninguém te conta isso');
    const w = words([['Então,', 10.0, 10.4], ['tipo', 10.5, 10.8], ['ninguém', 11.0, 11.4], ['te', 11.4, 11.5], ['conta', 11.5, 11.9], ['fim', 39.0, 39.5]]);
    expect(skipLeadIn({ start: 9.9, end: 40 }, w)).toEqual({ start: 11, end: 40 });
    // Nothing to cut.
    expect(skipLeadIn({ start: 10.9, end: 40 }, w)).toEqual({ start: 10.9, end: 40 });
    // Never more than a fifth of a short clip.
    expect(skipLeadIn({ start: 9.9, end: 15 }, w)).toEqual({ start: 9.9, end: 15 });
  });

  it('judges the hook on what the clip opens with after the cut', () => {
    const seg = (text: string) => [{ index: 0, start: 0, end: 30, text, speaker: null, confidence: 0.9 }];
    const base = { start: 0, end: 30, videoDurationSec: 600 };
    const plain = scoreCandidate({ ...base, segments: seg('x'), text: 'Ninguém te conta isso: a verdade é que 90% desistem no primeiro mês.' });
    const padded = scoreCandidate({ ...base, segments: seg('x'), text: 'Então tipo ninguém te conta isso: a verdade é que 90% desistem no primeiro mês.' });
    expect(padded.factors.hook).toBeCloseTo(plain.factors.hook, 5);
  });
});
