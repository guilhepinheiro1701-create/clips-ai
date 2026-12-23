/** Reading the numbers back: the four platforms' readers against a fake fetch, and what is compared from them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { engagement, median, patterns, type AnalysedVideo } from '@/lib/analytics';
import { gained, matchDraft, statsDue } from '@/services/analytics';
import { facebookInsights, forgetRefused, instagramInsights, metricValue, readFacebookRetention } from '@/social/insights/meta';
import { tiktokInsights } from '@/social/insights/tiktok';
import { emptyStats } from '@/social/insights/types';
import { isoSeconds, readRetention, youtubeInsights } from '@/social/insights/youtube';

const tokens = { accessToken: 'tok' };
const who = { externalId: 'UCabc', handle: 'me' };
type Answer = { status?: number; json: unknown };

function fakeFetch(answer: (url: URL, body: string) => Answer) {
  const calls: URL[] = [];
  vi.stubGlobal('fetch', vi.fn(async (raw: string, init: RequestInit = {}) => {
    const url = new URL(raw);
    calls.push(url);
    const r = answer(url, String(init.body ?? ''));
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  }));
  return calls;
}
const no = (message: string, code: number, status = 400): Answer => ({ status, json: { error: { message, code } } });
beforeEach(() => forgetRefused());
afterEach(() => vi.unstubAllGlobals());

describe('YouTube', () => {
  const item = { id: 'v1', snippet: { title: 'T', publishedAt: '2026-12-01T10:00:00Z' }, contentDetails: { duration: 'PT1M3S' }, statistics: { viewCount: '900', likeCount: '50', commentCount: '4' }, status: { privacyStatus: 'public' } };

  it('joins the public totals with the watch numbers', async () => {
    fakeFetch((url) => (url.host.startsWith('youtubeanalytics')
      ? { json: { columnHeaders: ['video', 'views', 'engagedViews', 'estimatedMinutesWatched', 'averageViewDuration', 'averageViewPercentage', 'subscribersGained', 'shares'].map((name) => ({ name })), rows: [['v1', 800, 500, 400, 30, 47.63, 6, 9]] } }
      : { json: { items: [item] } }));
    const { videos, missing } = await youtubeInsights.videos(tokens, who, ['v1']);
    expect(missing).toEqual([]);
    expect(videos[0]).toMatchObject({ videoId: 'v1', durationSec: 63, views: 900, likes: 50, shares: 9, follows: 6, watchTimeSec: 24000, avgWatchSec: 30, avgWatchPct: 47.6, native: { engagedViews: 500 } });
  });

  it('keeps the totals and says why when Analytics refuses', async () => {
    fakeFetch((url) => (url.host.startsWith('youtubeanalytics') ? no('Request had insufficient authentication scopes.', 403, 403) : { json: { items: [item] } }));
    const { videos, missing } = await youtubeInsights.videos(tokens, who, ['v1']);
    expect(videos[0]).toMatchObject({ views: 900, watchTimeSec: null, shares: null });
    expect(missing[0]!.why).toContain('insufficient');
  });

  it('reads the retention curve in seconds and finds the drops', () => {
    const rows = [[0.01, 1], [0.1, 0.9], [0.5, 0.4], [0.9, 0.45], [1, 0.3]].map(([a, b]) => ({ elapsedVideoTimeRatio: a!, audienceWatchRatio: b!, relativeRetentionPerformance: 0.5 }));
    const r = readRetention(rows, 30)!;
    expect(r.watching_at_3s_pct).toBe(90);
    expect(r.watching_at_end_pct).toBe(30);
    expect(r.biggest_drops[0]).toMatchObject({ from_sec: 3, to_sec: 15, lost_pct: 50 });
    expect(r.replayed_parts).toEqual([{ from_sec: 15, to_sec: 27, gained_pct: 5 }]);
    expect(readRetention([], 30)).toBeNull();
  });

  it('reports each part it could not read and keeps the others', async () => {
    fakeFetch((url) => {
      const d = url.searchParams.get('dimensions');
      if (url.searchParams.get('metrics')?.includes('Revenue')) return no('Forbidden', 403, 403);
      return d === 'country' ? { json: { columnHeaders: [{ name: 'country' }, { name: 'views' }], rows: [['BR', 10]] } } : { json: {} };
    });
    const r = await youtubeInsights.detail(tokens, who, { ...emptyStats('v1'), publishedAt: '2026-12-01T10:00:00Z' });
    expect(r.parts.countries).toEqual([{ country: 'BR', views: 10 }]);
    expect(r.missing.find((m) => m.what === 'revenue')!.why).toMatch(/No permission/);
    expect(r.missing.find((m) => m.what === 'daily')!.why).toMatch(/no data/);
  });

  it('reads ISO lengths', () => expect([isoSeconds('PT45S'), isoSeconds('PT1H2M'), isoSeconds('P0D'), isoSeconds(undefined)]).toEqual([45, 3720, 0, null]));
});

describe('TikTok', () => {
  it('asks only for real video ids, 20 at a time', async () => {
    const bodies: string[] = [];
    fakeFetch((_u, body) => {
      bodies.push(body);
      return { json: { data: { videos: [{ id: '1', create_time: 1766000000, share_url: 'https://www.tiktok.com/@me/video/1?utm=x', duration: 30, view_count: 100, like_count: 0 }] }, error: { code: 'ok' } } };
    });
    const { videos } = await tiktokInsights.videos(tokens, who, ['v_inbox_file~x', ...Array.from({ length: 21 }, (_, i) => String(i + 1))]);
    expect(bodies.map((b) => (JSON.parse(b) as { filters: { video_ids: string[] } }).filters.video_ids.length)).toEqual([20, 1]);
    expect(videos[0]).toMatchObject({ url: 'https://www.tiktok.com/@me/video/1', views: 100, likes: 0, shares: null });
  });
});

describe('Meta', () => {
  const media = { id: 'm1', caption: 'c', timestamp: '2026-12-01T10:00:00+0000', permalink: 'https://www.instagram.com/reel/AbC/', media_product_type: 'REELS', like_count: 7, comments_count: 1 };

  it('drops only the metric Instagram no longer knows, and does not ask it again', async () => {
    const calls = fakeFetch((url) => {
      if (!url.pathname.endsWith('/insights')) return { json: media };
      const names = url.searchParams.get('metric')!.split(',');
      if (names.includes('reposts')) return no('(#100) metric[0] must be one of the following values: views', 100);
      return { json: { data: names.map((name) => ({ name, values: [{ value: name === 'ig_reels_avg_watch_time' ? 12340 : name === 'reels_skip_rate' ? 41.27 : 5 }] })) } };
    });
    const first = await instagramInsights.videos(tokens, who, ['m1']);
    expect(first.videos[0]).toMatchObject({ views: 5, likes: 5, avgWatchSec: 12.3, skipRatePct: 41.3, reposts: null });
    const before = calls.length;
    await instagramInsights.videos(tokens, who, ['m1']);
    expect(calls.length - before).toBe(2);
  });

  it('says which permission is off and still gives likes', async () => {
    fakeFetch((url) => (url.pathname.endsWith('/insights') ? no('(#10) Application does not have permission for this action', 10) : { json: media }));
    const { videos, missing } = await instagramInsights.videos(tokens, who, ['m1']);
    expect(videos[0]).toMatchObject({ likes: 7, comments: 1, views: null });
    expect(missing[0]!.why).toMatch(/permission/);
  });

  it('leaves out a deleted post', async () => {
    fakeFetch(() => no("Unsupported get request. Object with ID 'm1' does not exist, cannot be loaded due to missing permissions", 100));
    expect((await instagramInsights.videos(tokens, who, ['m1'])).videos).toEqual([]);
  });

  it('reads a Facebook Reel, without likes when they may not be read', async () => {
    fakeFetch((url) => {
      if (url.pathname.endsWith('/video_insights')) return { json: { data: [{ name: 'fb_reels_total_plays', values: [{ value: 300 }] }, { name: 'post_video_avg_time_watched', values: [{ value: 15000 }] }, { name: 'post_video_social_actions', values: [{ value: { SHARE: 3, COMMENT: 2 } }] }] } };
      return url.searchParams.get('fields')!.includes('likes') ? no('(#10) needs pages_read_user_content permission', 10) : { json: { id: 'f1', created_time: '2026-12-01T10:00:00+0000', permalink_url: '/reel/f1', length: 30, views: 200 } };
    });
    const { videos } = await facebookInsights.videos(tokens, who, ['f1']);
    expect(videos[0]).toMatchObject({ url: 'https://www.facebook.com/reel/f1', views: 300, avgWatchSec: 15, avgWatchPct: 50, shares: 3, comments: 2, likes: null });
  });

  it('reads totals, days and breakdowns', () => {
    expect(metricValue({ name: 'a', total_value: { value: 3 } })).toBe(3);
    expect(metricValue({ name: 'a', values: [{ value: 1, end_time: '2026-12-01T08:00:00+0000' }, { value: 2, end_time: '2026-12-02T08:00:00+0000' }] })).toEqual([{ day: '2026-12-01', value: 1 }, { day: '2026-12-02', value: 2 }]);
    expect(metricValue({ name: 'a', total_value: { breakdowns: [{ results: [{ dimension_values: ['BR'], value: 9 }] }] } })).toEqual({ BR: 9 });
    expect(readFacebookRetention({ 0: 1, 1: 0.5, 2: 0.25 }, 20)).toEqual([{ at_pct: 0, at_sec: 0, watching_pct: 100 }, { at_pct: 50, at_sec: 10, watching_pct: 50 }, { at_pct: 100, at_sec: 20, watching_pct: 25 }]);
  });
});

describe('comparing', () => {
  const v = (o: Partial<AnalysedVideo> & { views: number | null }): AnalysedVideo => ({ platform: 'youtube', publishedAt: '2026-12-01T21:00:00Z', durationSec: 20, hashtags: [], project: null, momentKind: null, hook: null, score: null, metrics: { views: o.views }, ...o });

  it('judges each platform by its own usual, and leaves unknown numbers out', () => {
    const list = [v({ views: 100 }), v({ views: 300, durationSec: 70 }), v({ views: 10, platform: 'tiktok' }), v({ views: 30, platform: 'tiktok', durationSec: 70 }), v({ views: null, durationSec: 70 })];
    const g = patterns(list, 'duration', 'views');
    expect(g.map((x) => [x.group, x.videos, x.against_usual])).toEqual([['60 to 90s', 2, 1.5], ['15 to 30s', 2, 0.5]]);
    expect(g[0]!.weak).toBe(true);
    expect(patterns(list, 'hour', 'views')[0]!.group).toBe('18h');
  });

  it('counts engagement only over what is known', () => {
    expect(engagement({ views: 200, likes: 10, comments: 2, shares: null, saves: null })).toBe(6);
    expect(engagement({ views: 0, likes: 1, comments: null, shares: null, saves: null })).toBeNull();
    expect(median([4, 1, 3])).toBe(3);
    expect(median([])).toBeNull();
  });

  it('knows what was won since a day, only with a reading that old', () => {
    const at = new Date('2026-12-20T15:00:00Z');
    const days = [{ day: '2026-12-12', views: 100 }, { day: '2026-12-19', views: 400 }];
    expect(gained(days, 500, 1, at)).toBe(100);
    expect(gained(days, 500, 7, at)).toBe(400);
    expect(gained(days.slice(1), 500, 7, at)).toBeNull();
  });

  it('reads new posts often and old ones once a day', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    const ago = (h: number) => new Date(now.getTime() - h * 3600_000);
    expect(statsDue(ago(10), ago(2), now)).toBe(true);
    expect(statsDue(ago(24 * 5), ago(3), now)).toBe(false);
    expect(statsDue(ago(24 * 30), ago(12), now)).toBe(false);
    expect(statsDue(ago(24 * 30), null, now)).toBe(true);
  });

  it('links a TikTok draft only when one video fits', () => {
    const video = (id: string, sec: number, at: string) => ({ ...emptyStats(id), durationSec: sec, publishedAt: at });
    const post = { publishedAt: new Date('2026-12-10T12:00:00Z'), durationSec: 31.4 };
    const one = video('1', 31, '2026-12-10T15:00:00Z');
    expect(matchDraft(post, [one, video('2', 50, '2026-12-10T15:00:00Z'), video('3', 31, '2026-12-01T15:00:00Z')], new Set())?.videoId).toBe('1');
    expect(matchDraft(post, [one, video('4', 32, '2026-12-11T15:00:00Z')], new Set())).toBeNull();
    expect(matchDraft(post, [one], new Set(['1']))).toBeNull();
  });
});
