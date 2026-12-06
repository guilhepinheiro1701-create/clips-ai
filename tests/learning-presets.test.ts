/** Learning presets: neurons from examples, the owner's overrides, and the AI's ratings. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ prisma: {} }));

import { applyNeurons, learnedNeurons, neuronsOf, parseRatings } from '@/services/learning';
import { DEFAULT_PROCESSING_OPTIONS } from '@/types';

const ready = (label: string, factors: Record<string, number>) => ({ label, status: 'ready', factors });

describe('neurons', () => {
  it('start at 1 with nothing learned', () => {
    const n = learnedNeurons([]);
    expect(Object.values(n).every((v) => v === 1)).toBe(true);
  });

  it('rise for what the wanted examples show and fall for what the avoided ones show', () => {
    const n = learnedNeurons([
      ready('want', { emotion: 0.95, information: 0.2 }),
      ready('want', { emotion: 0.85, information: 0.3 }),
      ready('avoid', { information: 0.9 }),
    ]);
    expect(n.emotion).toBeGreaterThan(1.5);
    expect(n.information).toBeLessThan(0.6);
    expect(n.hook).toBe(1);
  });

  it('ignore examples not yet learned, and stay within bounds', () => {
    const n = learnedNeurons([{ label: 'want', status: 'pending', factors: { emotion: 1 } }, ready('want', { surprise: 50 })]);
    expect(n.emotion).toBe(1);
    expect(n.surprise).toBeLessThanOrEqual(2.5);
  });

  it('let a hand-set value win over the learned one', () => {
    const n = neuronsOf({ overrides: { hook: 2, nonsense: 9 }, examples: [ready('want', { hook: 0.1 })] });
    expect(n.values.hook).toBe(2);
    expect(n.learned.hook).toBeLessThan(1);
    expect(n.overridden).toEqual(['hook']);
    expect(n.values).not.toHaveProperty('nonsense');
  });

  it('scale a project\'s weights', () => {
    const before = DEFAULT_PROCESSING_OPTIONS.weights.hook;
    const after = applyNeurons(DEFAULT_PROCESSING_OPTIONS, { hook: 2 }).weights.hook;
    expect(after).toBeCloseTo(before * 2, 3);
  });
});

describe('the AI\'s rating of an example', () => {
  it('is read from JSON, even wrapped in text, and scaled to 0-1', () => {
    const factors = Object.fromEntries(
      ['hook', 'clarity', 'context', 'emotion', 'surprise', 'information', 'storytelling', 'topicShift', 'speechIntensity', 'retention'].map((k) => [k, 0.5]),
    );
    const parsed = parseRatings(`Sure: {"title":"Briga no podcast","factors":${JSON.stringify({ ...factors, emotion: 9 })}}`);
    expect(parsed?.title).toBe('Briga no podcast');
    expect(parsed?.factors.emotion).toBe(0.9);
  });

  it('is refused when most factors are missing', () => {
    expect(parseRatings('{"title":"x","factors":{"hook":0.4}}')).toBeNull();
    expect(parseRatings('no json here')).toBeNull();
  });
});

describe('learning next to a running video', () => {
  it('waits while a video is processed or rendered, then goes ahead', async () => {
    const { waitForIdleWorker } = await import('@/services/learning');
    let calls = 0;
    await waitForIdleWorker(async () => ++calls < 3, { pollMs: 1, maxMs: 10_000 });
    expect(calls).toBe(3);
  });

  it('does not wait forever', async () => {
    const { waitForIdleWorker } = await import('@/services/learning');
    const start = Date.now();
    await waitForIdleWorker(async () => true, { pollMs: 5, maxMs: 30 });
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
