/** The MCP posting tools: how post_clip turns its arguments into the app's own API call. */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ prisma: {} }));

import { TOOLS } from '@/services/mcp';

const tool = (name: string) => TOOLS.find((t) => t.name === name)!;

function stubApi(responses: Record<string, unknown>) {
  const sent: Array<{ method: string; path: string; body: unknown }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const p = new URL(url).pathname + new URL(url).search;
      const method = init.method ?? 'GET';
      sent.push({ method, path: p, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const key = `${method} ${new URL(url).pathname}`;
      return new Response(JSON.stringify(responses[key] ?? {}), { status: 200 });
    }),
  );
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

describe('MCP posting tools', () => {
  it('list_review_items asks for the clips waiting for fixes and shows their open notes with times', async () => {
    const sent = stubApi({
      'GET /api/review': {
        items: [
          {
            id: 'r1', status: 'fix_requested', clip: { id: 'c1', title: 'T', projectId: 'p1' },
            notes: [{ id: 'n1', atSec: 72.4, text: 'rosto fora do quadro', status: 'open' }, { id: 'n2', atSec: null, text: 'ok', status: 'resolved' }],
          },
        ],
      },
    });
    const r = (await tool('list_review_items').run({})) as Array<{ open_notes: unknown[] }>;
    expect(sent[0]!.path).toBe('/api/review?status=fix_requested');
    expect(r[0]!.open_notes).toEqual([{ note_id: 'n1', at: '1:12', at_sec: 72.4, text: 'rosto fora do quadro' }]);
  });

  it('update_post sends only what changes, and cancel_post cancels', async () => {
    const sent = stubApi({ 'PATCH /api/social/posts/p1': { post: { id: 'p1', status: 'scheduled' } } });
    await tool('update_post').run({ post_id: 'p1', hashtags: ['#a', 'b'], schedule_at: '2027-01-02T18:00:00-03:00' });
    await tool('cancel_post').run({ post_id: 'p1' });
    expect(sent.map((s) => s.body)).toEqual([{ action: 'edit', hashtags: ['a', 'b'], scheduleAt: '2027-01-02T18:00:00-03:00' }, { action: 'cancel' }]);
  });

  it('offers list_social_accounts, post_clip and get_post_status', () => {
    expect(TOOLS.map((t) => t.name)).toEqual(expect.arrayContaining([
        'list_social_accounts', 'post_clip', 'get_post_status', 'submit_for_review', 'list_review_items', 'get_review_item',
        'resolve_review_notes', 'update_clip', 'reframe_clip', 'get_clip_captions', 'edit_clip_captions',
      ]));
  });

  it('post_clip picks each platform’s account and applies per-platform overrides', async () => {
    const sent = stubApi({
      'GET /api/social': { accounts: [{ id: 'yt1', platform: 'youtube' }, { id: 'tt1', platform: 'tiktok' }], platforms: [] },
      'POST /api/social/posts': { posts: [{ id: 'p1', platform: 'youtube', status: 'scheduled' }] },
    });
    await tool('post_clip').run({
      clip_id: 'c1',
      platforms: ['youtube', 'tiktok'],
      title: 'Clutch',
      caption: 'Watch',
      hashtags: ['gaming'],
      privacy: 'public',
      per_platform: { tiktok: { privacy: 'SELF_ONLY', caption: 'TikTok text' }, youtube: { category_id: '24' } },
      schedule_at: '2026-12-09T18:00:00-03:00',
    });
    const post = sent.find((s) => s.method === 'POST')!;
    expect(post.body).toEqual({
      clipId: 'c1',
      scheduleAt: '2026-12-09T18:00:00-03:00',
      targets: [
        { accountId: 'yt1', title: 'Clutch', caption: 'Watch', hashtags: ['gaming'], privacy: 'public', options: { categoryId: '24' } },
        { accountId: 'tt1', title: 'Clutch', caption: 'TikTok text', hashtags: ['gaming'], privacy: 'SELF_ONLY', options: {} },
      ],
    });
  });

  it('schedule_review_item posts an approved item with its reviewed text at the chosen time', async () => {
    const sent = stubApi({
      'GET /api/review/r1': { item: { status: 'approved' } },
      'POST /api/review/r1/post': { posts: [{ id: 'p1', platform: 'youtube', status: 'scheduled', scheduledAt: '2026-12-10T15:00:00.000Z' }] },
    });
    const r = await tool('schedule_review_item').run({ review_id: 'r1', schedule_at: '2026-12-10T12:00:00-03:00' });
    expect(sent.find((s) => s.method === 'POST')!.body).toEqual({ platforms: 'all', scheduleAt: '2026-12-10T12:00:00-03:00' });
    expect(r).toEqual([{ post_id: 'p1', platform: 'youtube', status: 'scheduled', scheduled_at: '2026-12-10T15:00:00.000Z' }]);
  });

  it('schedule_review_item refuses an item the owner has not approved', async () => {
    const sent = stubApi({ 'GET /api/review/r1': { item: { status: 'pending' } } });
    await expect(tool('schedule_review_item').run({ review_id: 'r1', schedule_at: '2026-12-10T12:00:00-03:00' })).rejects.toThrow(/not approved/);
    expect(sent.some((s) => s.method === 'POST')).toBe(false);
  });

  it('post_clip says which platform has no account', async () => {
    stubApi({ 'GET /api/social': { accounts: [], platforms: [] } });
    await expect(tool('post_clip').run({ clip_id: 'c1', platforms: ['instagram'] })).rejects.toThrow(/No instagram account/);
  });
});
