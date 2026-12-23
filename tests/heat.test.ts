/** The weekday by time of day map: Brasília time, each network against itself. */
import { expect, it } from 'vitest';
import { heat, type AnalysedVideo } from '@/lib/analytics';

const video = (publishedAt: string, platform: string, views: number): AnalysedVideo => ({ publishedAt, platform, metrics: { views }, durationSec: null, hashtags: [], project: null, momentKind: null, hook: null, score: null });

it('puts each video in its Brasília cell, measured against its own network', () => {
  // Friday 21:30 UTC is 18:30 in Brasília; Saturday 01:00 UTC is still Friday night there.
  const r = heat([video('2026-12-25T21:30:00Z', 'tiktok', 200), video('2026-12-22T12:00:00Z', 'tiktok', 100), video('2026-12-26T01:00:00Z', 'youtube', 5)], 'views');
  const friday = r.grid.find((g) => g.weekday === 'Friday')!;
  expect(friday.videos).toEqual([0, 0, 0, 0, 0, 1, 1]);
  expect(friday.values[5]).toBe(1.33);
  expect(friday.values[6]).toBe(1);
  expect(r.best[0]).toMatchObject({ weekday: 'Friday', slot: '18h-21h', weak: true });
  expect(r.videos).toBe(3);
});

it('has nothing to say without videos', () => expect(heat([], 'views')).toMatchObject({ best: [], videos: 0 }));
