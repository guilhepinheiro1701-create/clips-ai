/** The weekday by time of day map: Brasília time, each network against itself. */
import { expect, it } from 'vitest';
import { heat, stoppedAt, type AnalysedVideo } from '@/lib/analytics';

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

it('says where a video stopped, and only once it is old enough', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  const old = '2026-12-20T12:00:00Z';
  expect([0, 59, 60, 580, 1000, 9999, 10_000].map((v) => stoppedAt(v, old, now))).toEqual(['not_shown', 'not_shown', 'opening', 'opening', 'middle', 'middle', 'spread']);
  expect(stoppedAt(5, '2026-12-26T12:00:00Z', now)).toBeNull();
  expect(stoppedAt(40_000, '2026-12-27T11:00:00Z', now)).toBe('spread');
  expect(stoppedAt(null, old, now)).toBeNull();
});
