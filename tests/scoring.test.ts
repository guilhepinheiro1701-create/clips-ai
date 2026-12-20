import { describe, expect, it } from 'vitest';
import { normalizeWeights, scoreCandidate } from '@/ai/scoring';
import { DEFAULT_SCORE_WEIGHTS, SCORE_FACTORS, type TranscriptSegmentData } from '@/types';

function seg(start: number, end: number, text: string, index = 0): TranscriptSegmentData {
  return { index, start, end, text, speaker: 'speaker_1', confidence: 0.9 };
}

const STRONG = [
  'Nobody tells you this about building a product, and it cost me two years to figure it out.',
  'I spent eleven months writing code before a single person outside my apartment saw it.',
  'And then we launched, and forty-one people signed up. Forty-one.',
  'So the lesson is brutal but simple: talk to twenty people before you write twenty lines of code.',
].join(' ');

const WEAK = 'and um so yeah you know like basically the thing is uh';

describe('scoreCandidate', () => {
  it('produces a score inside the display range', () => {
    const result = scoreCandidate({
      text: STRONG,
      segments: [seg(0, 40, STRONG)],
      start: 0,
      end: 40,
      videoDurationSec: 600,
    });
    expect(result.total).toBeGreaterThanOrEqual(20);
    expect(result.total).toBeLessThanOrEqual(99);
  });

  it('emits every factor in 0..1', () => {
    const result = scoreCandidate({
      text: STRONG,
      segments: [seg(0, 40, STRONG)],
      start: 0,
      end: 40,
      videoDurationSec: 600,
    });
    for (const factor of SCORE_FACTORS) {
      expect(result.factors[factor], factor).toBeGreaterThanOrEqual(0);
      expect(result.factors[factor], factor).toBeLessThanOrEqual(1);
    }
  });

  it('ranks a hook-and-payoff passage above filler', () => {
    const strong = scoreCandidate({
      text: STRONG,
      segments: [seg(0, 40, STRONG)],
      start: 0,
      end: 40,
      videoDurationSec: 600,
    });
    const weak = scoreCandidate({
      text: WEAK,
      segments: [seg(0, 40, WEAK)],
      start: 0,
      end: 40,
      videoDurationSec: 600,
    });
    expect(strong.total).toBeGreaterThan(weak.total);
  });

  it('is deterministic — the same input always scores the same', () => {
    const input = {
      text: STRONG,
      segments: [seg(0, 40, STRONG)],
      start: 0,
      end: 40,
      videoDurationSec: 600,
    };
    expect(scoreCandidate(input).total).toBe(scoreCandidate(input).total);
  });

  it('penalises a clip that opens mid-sentence', () => {
    const clean = 'This is the one thing that changed how I work. It saved me hours every week.';
    const dangling = 'and that is why it saved me hours every week, which was surprising.';

    const cleanScore = scoreCandidate({
      text: clean,
      segments: [seg(0, 20, clean)],
      start: 0,
      end: 20,
      videoDurationSec: 300,
    });
    const danglingScore = scoreCandidate({
      text: dangling,
      segments: [seg(0, 20, dangling)],
      start: 0,
      end: 20,
      videoDurationSec: 300,
    });

    expect(cleanScore.factors.selfContained).toBeGreaterThan(danglingScore.factors.selfContained);
  });

  it('always attaches at least one explanation', () => {
    const result = scoreCandidate({
      text: WEAK,
      segments: [seg(0, 10, WEAK)],
      start: 0,
      end: 10,
      videoDurationSec: 100,
    });
    expect(result.highlights.length).toBeGreaterThan(0);
  });

  it('respects custom weights', () => {
    const input = {
      text: STRONG,
      segments: [seg(0, 40, STRONG)],
      start: 0,
      end: 40,
      videoDurationSec: 600,
    };
    const emotionOnly = scoreCandidate(input, {
      ...Object.fromEntries(SCORE_FACTORS.map((f) => [f, 0])),
      emotion: 10,
    } as never);
    const base = scoreCandidate(input);
    expect(emotionOnly.total).not.toBe(base.total);
    expect(emotionOnly.weights.emotion).toBe(10);
  });

  it('blends LLM hints with the heuristic rather than replacing it', () => {
    const input = {
      text: WEAK,
      segments: [seg(0, 20, WEAK)],
      start: 0,
      end: 20,
      videoDurationSec: 300,
    };
    const plain = scoreCandidate(input);
    const hinted = scoreCandidate({ ...input, llmHints: { hook: 1, emotion: 1 } });

    expect(hinted.factors.hook).toBeGreaterThan(plain.factors.hook);
    // Blended, not overwritten: a 1.0 hint cannot produce a 1.0 factor when
    // the heuristic disagrees.
    expect(hinted.factors.hook).toBeLessThan(1);
  });
});

describe('normalizeWeights', () => {
  it('fills in missing factors from the defaults', () => {
    const w = normalizeWeights({ hook: 3 });
    expect(w.hook).toBe(3);
    expect(w.clarity).toBe(DEFAULT_SCORE_WEIGHTS.clarity);
  });

  it('rejects negative and non-finite weights', () => {
    const w = normalizeWeights({ hook: -5, emotion: Number.NaN } as never);
    expect(w.hook).toBe(DEFAULT_SCORE_WEIGHTS.hook);
    expect(w.emotion).toBe(DEFAULT_SCORE_WEIGHTS.emotion);
  });

  it('falls back to defaults when every weight is zero', () => {
    const allZero = Object.fromEntries(SCORE_FACTORS.map((f) => [f, 0])) as never;
    expect(normalizeWeights(allZero)).toEqual(DEFAULT_SCORE_WEIGHTS);
  });
});

describe('v3 factors', () => {
  const seg = (i: number, start: number, end: number, text: string, speaker = 'speaker_1'): TranscriptSegmentData => ({
    index: i, start, end, text, speaker, confidence: 0.9,
  });
  const score = (segments: TranscriptSegmentData[], extra: Record<string, unknown> = {}) =>
    scoreCandidate({
      text: segments.map((s) => s.text).join(' '),
      segments,
      start: segments[0].start,
      end: segments[segments.length - 1].end,
      videoDurationSec: 600,
      ...extra,
    }).factors;

  it('finds the line people would quote', () => {
    const quotable = score([seg(0, 0, 6, 'So I spent a lot of years doing this.'), seg(1, 6, 12, 'The secret is not working harder, it is working on the right thing.')]);
    const flat = score([seg(0, 0, 6, 'So we went to the store and then we went home after that and it was a normal day overall really.')]);
    expect(quotable.quotable).toBeGreaterThan(0.7);
    expect(flat.quotable).toBeLessThan(0.45);
  });

  it('rewards a back-and-forth and stays neutral for a monologue', () => {
    const talk = score([
      seg(0, 0, 4, 'Do you really think that works?', 'a'),
      seg(1, 4, 9, 'Absolutely, I have seen it every time.', 'b'),
      seg(2, 9, 12, 'Every single time?', 'a'),
      seg(3, 12, 18, 'Every time. Here is why.', 'b'),
      seg(4, 18, 24, 'Okay but what about cost?', 'a'),
      seg(5, 24, 30, 'Cost goes down, that is the point.', 'b'),
    ]);
    const mono = score([seg(0, 0, 10, 'Let me tell you about my day.'), seg(1, 10, 20, 'It was long.')]);
    expect(talk.exchange).toBeGreaterThan(0.75);
    expect(mono.exchange).toBeCloseTo(0.45, 2);
  });

  it('notices a strong opinion', () => {
    const take = score([seg(0, 0, 8, 'Unpopular opinion: college is overrated and honestly most degrees are a scam.')]);
    const mild = score([seg(0, 0, 8, 'College can be useful for some people depending on the field.')]);
    expect(take.hotTake).toBeGreaterThan(0.6);
    expect(mild.hotTake).toBeLessThan(0.2);
  });

  it('measures cuts per minute from the scenes, neutral without them', () => {
    const segs = [seg(0, 0, 30, 'A normal line of speech for the test.'), seg(1, 30, 60, 'Another normal line.')];
    const cuts = Array.from({ length: 8 }, (_, i) => ({ start: 5 + i * 7, end: 12 + i * 7, score: 0.8 }));
    expect(score(segs).visualPace).toBe(0.5);
    expect(score(segs, { scenes: cuts }).visualPace).toBeGreaterThan(0.9);
    expect(score(segs, { scenes: [{ start: 0, end: 60, score: 1 }] }).visualPace).toBeLessThan(0.45);
  });
});

describe('v4 short-form rules', () => {
  const BODY =
    'Quantas peças tem um dominó de zero a seis? Vinte e oito peças, e ninguém acertou. ' +
    'Ele chutou trinta e dois, ela chutou vinte, e a resposta certa era vinte e oito.';

  it('prefers 20-40 s over long clips', async () => {
    const { lengthFit } = await import('@/ai/scoring');
    expect(lengthFit(30)).toBe(1);
    expect(lengthFit(60)).toBeLessThan(lengthFit(30));
    expect(lengthFit(10)).toBeLessThan(1);
  });

  it('penalises silence before the first word', () => {
    const tight = scoreCandidate({ text: BODY, segments: [seg(0.1, 25, BODY)], start: 0, end: 25, videoDurationSec: 600 });
    const late = scoreCandidate({ text: BODY, segments: [seg(2.5, 25, BODY)], start: 0, end: 25, videoDurationSec: 600 });
    expect(late.factors.hook).toBeLessThan(tight.factors.hook);
  });

  it('penalises a clip that runs into the next question', () => {
    const spill = `${BODY} Beleza, vamos pra próxima pergunta.`;
    const clean = scoreCandidate({ text: BODY, segments: [seg(0, 25, BODY)], start: 0, end: 25, videoDurationSec: 600 });
    const dirty = scoreCandidate({ text: spill, segments: [seg(0, 25, spill)], start: 0, end: 25, videoDurationSec: 600 });
    expect(dirty.factors.payoff).toBeLessThan(clean.factors.payoff);
    expect(dirty.highlights).toContain('Ends into the next topic');
  });
});
