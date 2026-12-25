/**
 * Learning from what a user keeps: a few points of score toward the clips
 * they render, edges moved the way they move them — and nothing at all until
 * there is enough evidence.
 */
import { describe, expect, it } from 'vitest';
import { MAX_TASTE_POINTS, applyTaste, learnEdges, learnTaste, nudgeWindow, tasteAdjustment, type FeedbackExample } from '@/ai/taste';

/** A user who keeps the clips chat laughed at, and deletes the loud ones nobody reacted to. */
function examples(kept: number, rejected: number): FeedbackExample[] {
  const out: FeedbackExample[] = [];
  for (let i = 0; i < kept; i++) out.push({ kind: 'kept', factors: { chatReaction: 0.75 + (i % 3) * 0.08, voiceEnergy: 0.5 + (i % 2) * 0.2, hook: 0.6 } });
  for (let i = 0; i < rejected; i++) out.push({ kind: 'rejected', factors: { chatReaction: 0.2 + (i % 3) * 0.08, voiceEnergy: 0.55 + (i % 2) * 0.2, hook: 0.6 } });
  return out;
}

describe('learnTaste', () => {
  it('waits for enough of both kinds of evidence', () => {
    expect(learnTaste(examples(10, 2))).toBeNull();
    expect(learnTaste(examples(2, 10))).toBeNull();
    expect(learnTaste(examples(3, 3))).not.toBeNull();
  });

  it('finds what separates kept from deleted, and pulls new clips toward it', () => {
    const model = learnTaste(examples(12, 12))!;
    expect(model.drivers[0]).toEqual({ factor: 'chatReaction', direction: 1 });
    // A factor that does not separate them is not a driver.
    expect(model.drivers.some((d) => d.factor === 'hook')).toBe(false);
    const likeKept = tasteAdjustment(model, { chatReaction: 0.85, voiceEnergy: 0.6, hook: 0.6 });
    const likeRejected = tasteAdjustment(model, { chatReaction: 0.2, voiceEnergy: 0.6, hook: 0.6 });
    expect(likeKept).toBeGreaterThan(2);
    expect(likeRejected).toBeLessThan(-2);
    expect(Math.abs(likeKept)).toBeLessThanOrEqual(MAX_TASTE_POINTS);
  });

  it('trusts more evidence more', () => {
    const few = learnTaste(examples(3, 3))!;
    const many = learnTaste(examples(30, 30))!;
    const clip = { chatReaction: 0.9, voiceEnergy: 0.6, hook: 0.6 };
    expect(tasteAdjustment(many, clip)).toBeGreaterThan(tasteAdjustment(few, clip));
  });

  it('ignores factors only some examples carry', () => {
    const ex = examples(6, 6);
    ex[0].factors.aiVerdict = 1;
    const model = learnTaste(ex)!;
    expect(model.weights.aiVerdict).toBeUndefined();
  });

  it('moves scores by a few points and says so when a clip fits', () => {
    const model = learnTaste(examples(20, 20))!;
    const clip = (chatReaction: number) => ({ score: { total: 70, highlights: ['Chat exploded'], factors: { chatReaction, voiceEnergy: 0.6, hook: 0.6 } } });
    const [good, bad] = applyTaste([clip(0.9), clip(0.15)], model);
    expect(good.score.total).toBeGreaterThan(72);
    expect(good.score.total).toBeLessThanOrEqual(70 + MAX_TASTE_POINTS);
    expect(good.score.highlights).toContain('Like the clips you keep');
    expect(bad.score.total).toBeLessThan(68);
    expect(applyTaste([clip(0.9)], null)[0].score.total).toBe(70);
  });
});

describe('learnEdges', () => {
  it('takes the typical move, shrunk while evidence is thin and capped', () => {
    expect(learnEdges([{ startDelta: -4, endDelta: 2 }, { startDelta: -4, endDelta: 2 }], 'shorts')).toBeNull();
    const habit = learnEdges(Array.from({ length: 6 }, () => ({ startDelta: -4, endDelta: 2 })), 'shorts')!;
    expect(habit.startOffset).toBeCloseTo(-4 * 0.6, 2);
    expect(habit.endOffset).toBeCloseTo(2 * 0.6, 2);
    // One wild extension is another clip, not a habit: it does not even count.
    const robust = learnEdges([...Array.from({ length: 6 }, () => ({ startDelta: -3, endDelta: 0 })), { startDelta: -120, endDelta: 0 }], 'video')!;
    expect(robust.startOffset).toBeCloseTo(-3 * 0.6, 2);
    expect(learnEdges(Array.from({ length: 40 }, () => ({ startDelta: -6, endDelta: 0 })), 'shorts')!.startOffset).toBe(-2.5);
    expect(learnEdges(Array.from({ length: 40 }, () => ({ startDelta: -60, endDelta: 0 })), 'long')!.startOffset).toBe(-30);
  });

  it('learns nothing from trims that go both ways', () => {
    expect(learnEdges([{ startDelta: -3, endDelta: 1 }, { startDelta: 3, endDelta: -1 }, { startDelta: 0.1, endDelta: 0 }], 'video')).toBeNull();
  });
});

describe('nudgeWindow', () => {
  const lines = Array.from({ length: 20 }, (_, i) => ({ start: i * 5 + 0.2, end: i * 5 + 4.6 }));
  const bounds = { lo: 0, hi: 100, minSec: 10, maxSec: 60 };

  it('moves the edges to the nearest sentence edge in the habit\'s direction', () => {
    const w = nudgeWindow({ start: 30.2, end: 54.85 }, { startOffset: -4, endOffset: 3, examples: 5 }, lines, bounds);
    expect(w.start).toBe(25.2);
    expect(w.end).toBe(59.85);
  });

  it('keeps the window when the habit would break the limits or cut the peak', () => {
    const habit = { startOffset: 4, endOffset: 0, examples: 5 };
    expect(nudgeWindow({ start: 30.2, end: 41 }, habit, lines, bounds)).toEqual({ start: 30.2, end: 41 });
    expect(nudgeWindow({ start: 30.2, end: 60 }, habit, lines, { ...bounds, keep: { start: 31, end: 33 } })).toEqual({ start: 30.2, end: 60 });
    expect(nudgeWindow({ start: 30.2, end: 60 }, null, lines, bounds)).toEqual({ start: 30.2, end: 60 });
  });
});
