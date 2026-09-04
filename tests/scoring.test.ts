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
