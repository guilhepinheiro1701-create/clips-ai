/**
 * The playbook of ideal moments: named from signals, framed by kind, and
 * written into every AI prompt that picks or judges clips.
 */
import { describe, expect, it } from 'vitest';
import { MOMENT_KINDS, PLAYBOOK, explainKind, guessStreamKind, guessVideoKind, playbookPrompt } from '@/ai/moment-kinds';
import { discoverySystemPrompt } from '@/ai/discovery';
import { judgeSystemPrompt, parseVerdict, JUDGE_SCHEMA } from '@/ai/stream-judge';
import { ANALYZE_SYSTEM_PROMPT } from '@/ai/providers/prompts';
import { rankSystemPrompt } from '@/ai/rank';

const base = { dominant: null, reactionZ: 0, audioZ: 0, motionZ: 0, clipRequests: 0, streamerCall: 0, sustainSec: 0, talkCategory: false, text: '' } as const;

describe('naming a stream moment', () => {
  it('reads the kind from what chat typed', () => {
    expect(guessStreamKind({ ...base, dominant: 'laugh', reactionZ: 5 }).kind).toBe('funny');
    expect(guessStreamKind({ ...base, dominant: 'fail', reactionZ: 4 }).kind).toBe('fail');
    expect(guessStreamKind({ ...base, dominant: 'wholesome' }).kind).toBe('wholesome');
    expect(guessStreamKind({ ...base, dominant: 'rage' }).kind).toBe('rage');
  });

  it('tells a clutch play from a celebration by the picture and the category', () => {
    expect(guessStreamKind({ ...base, dominant: 'hype', motionZ: 3 }).kind).toBe('clutch');
    expect(guessStreamKind({ ...base, dominant: 'hype', motionZ: 3, talkCategory: true }).kind).toBe('hype');
  });

  it('lets what was said name it more precisely', () => {
    const story = guessStreamKind({ ...base, dominant: 'laugh', reactionZ: 4, text: 'então, uma vez quando eu era pequeno eu caí do telhado' });
    expect(story.kind).toBe('story');
    expect(story.evidence.join(' ')).toMatch(/story/);
    expect(guessStreamKind({ ...base, text: 'unpopular opinion: this game is overrated' }).kind).toBe('hot_take');
  });

  it('falls back on how the streamer sounded, and is unsure when little points anywhere', () => {
    expect(guessStreamKind({ ...base, streamerCall: 1 }).kind).toBe('reaction');
    expect(guessStreamKind({ ...base, audioZ: 4, sustainSec: 30 }).kind).toBe('rage');
    expect(guessStreamKind({ ...base, audioZ: 4 }).kind).toBe('shock');
    expect(guessStreamKind(base).confidence).toBeLessThan(0.35);
    expect(guessStreamKind({ ...base, dominant: 'laugh', reactionZ: 6, sustainSec: 30, text: 'kkkkkkk' }).confidence).toBeGreaterThan(0.8);
  });
});

describe('naming a video window', () => {
  it('reads the kind from the factors, and declines when nothing stands out', () => {
    expect(guessVideoKind({ hotTake: 0.8 }, '').kind).toBe('hot_take');
    expect(guessVideoKind({ storytelling: 0.8, payoff: 0.7 }, '').kind).toBe('story');
    expect(guessVideoKind({ exchange: 0.9 }, '').kind).toBe('debate');
    expect(guessVideoKind({ hook: 0.3 }, '').confidence).toBeLessThan(0.4);
  });

  it('explains the pick with the kind, the evidence and what makes it work', () => {
    const text = explainKind({ kind: 'fail', confidence: 0.8, evidence: ['chat typing F / L / RIP'] });
    expect(text).toBe(`Fail (chat typing F / L / RIP): ${PLAYBOOK.fail.ideal}`);
  });
});

describe('the playbook in the prompts', () => {
  it('lists every kind with its cues, framing and anti-pattern', () => {
    const text = playbookPrompt();
    for (const k of MOMENT_KINDS) expect(text).toContain(`- ${k} (`);
    expect(text).toContain('Not this: Chat hype for a raid');
  });

  it('is in every prompt that picks, judges or ranks clips, and the judge answers with a kind', () => {
    for (const prompt of [
      discoverySystemPrompt({ minSec: 20, maxSec: 60, perChunk: 4, focus: 'auto' as never }),
      judgeSystemPrompt({ minSec: 20, maxSec: 60, mode: 'shorts' }),
      judgeSystemPrompt({ minSec: 600, maxSec: 1800, mode: 'long' }),
      ANALYZE_SYSTEM_PROMPT(['hook']),
      rankSystemPrompt('shorts'),
    ]) {
      expect(prompt).toContain('IDEAL MOMENTS TO CLIP');
    }
    expect((JUDGE_SCHEMA.properties as Record<string, { enum?: string[] }>).kind.enum).toEqual([...MOMENT_KINDS]);
    const brief = { id: 'm1', lines: [{ id: 0, start: 0, end: 5, text: 'x', speaker: null, segmentIndices: [0] }], peakLine: 0, chatSample: [], dominant: null, clipRequests: 0, category: null };
    expect(parseVerdict('{"keep":true,"score":80,"kind":"clutch","startLine":0,"endLine":0,"title":"t","reason":"r"}', brief)?.kind).toBe('clutch');
    expect(parseVerdict('{"keep":true,"score":80,"kind":"banana","startLine":0,"endLine":0,"title":"t","reason":"r"}', brief)?.kind).toBeNull();
  });
});
