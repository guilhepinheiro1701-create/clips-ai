import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ views: 10, updated: new Date(1000), finds: 0, saved: [] as Array<{ id: string; views: number }> }));
const api = vi.hoisted(() => ({ yt: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ prisma: {
  socialAccount: { findMany: async () => [{ id: 'a' }] },
  socialPost: {
    aggregate: async () => ({ _count: 1, _sum: { views: db.views }, _max: { updatedAt: db.updated } }),
    findMany: async () => { db.finds++; return [{ id: 'p', externalId: 'v1', platform: 'youtube', title: 'T', caption: '', url: null, views: db.views, publishedAt: new Date(), clipId: null, clip: null }]; },
    update: async ({ where, data }: { where: { id: string }; data: { views: number } }) => { db.saved.push({ id: where.id, ...data }); },
  },
} }));
vi.mock('@/social/service', () => ({ tokensFor: async () => ({ accessToken: 't' }) }));
vi.mock('@/rivals/read', () => ({ yt: api.yt }));
vi.mock('@/viewx/service', () => ({ latestSnapshot: async () => null, latestViewxId: async () => 'x1', syncViewx: vi.fn(), viewxState: async () => ({ lastSyncAt: null }) }));

import { metricsNow, metricsReport, readYoutubeViews, watch, youtubeReadAt } from '@/services/metrics';

beforeEach(() => { db.views = 10; db.finds = 0; db.saved = []; api.yt.mockReset(); });

describe('the live metrics panel', () => {
  it('answers without the report until something changed', async () => {
    const first = await metricsNow('u', 30);
    expect(first.metrics?.total).toBe(10);
    expect(await metricsNow('u', 30, first.stamp)).toEqual({ metrics: null, stamp: first.stamp });
    // The same facts for another reader come from what was kept.
    await metricsReport('u', 30);
    expect(db.finds).toBe(1);
    db.views = 25;
    const next = await metricsNow('u', 30, first.stamp);
    expect(next.stamp).not.toBe(first.stamp);
    expect(next.metrics?.total).toBe(25);
  });

  it('writes only the counters that moved', async () => {
    api.yt.mockResolvedValue({ items: [{ id: 'v1', statistics: { viewCount: '10' } }] });
    expect(await readYoutubeViews('u')).toBe(0);
    api.yt.mockResolvedValue({ items: [{ id: 'v1', statistics: { viewCount: '31' } }] });
    expect(await readYoutubeViews('u')).toBe(1);
    expect(db.saved).toEqual([{ id: 'p', views: 31 }]);
  });

  it('asks YouTube once a minute however often it is watched, and rests after an error', async () => {
    api.yt.mockResolvedValue({ items: [] });
    const t = Date.now();
    for (let s = 0; s < 59; s++) watch('w', t + s * 1000);
    await vi.waitFor(() => expect(youtubeReadAt('w')).not.toBeNull());
    expect(api.yt).toHaveBeenCalledTimes(1);
    api.yt.mockRejectedValue(new Error('quota'));
    watch('w', t + 60_000);
    await vi.waitFor(() => expect(api.yt).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 10));
    watch('w', t + 180_000);
    expect(api.yt).toHaveBeenCalledTimes(2);
  });
});
