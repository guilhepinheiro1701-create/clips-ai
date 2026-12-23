/** From the platforms to the reports, against the database: what is kept, linked and asked for. */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { sealKey } from '@/ai/keys';
import { prisma } from '@/lib/db';
import { refreshPostStats, videoReport, videoTable } from '@/services/analytics';

const dbUp = await prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false);

describe.runIf(dbUp)('analytics', () => {
  const users: string[] = [];
  const configs: string[] = [];
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.appSetting.deleteMany({ where: { key: { in: configs } } });
  });

  async function setup(platform: 'youtube' | 'tiktok', externalId: string) {
    const key = `social:${platform}:config`;
    if (!(await prisma.appSetting.findUnique({ where: { key } }))) {
      await prisma.appSetting.create({ data: { key, value: sealKey(JSON.stringify({ clientId: 'c', clientSecret: 's' })) } });
      configs.push(key);
    }
    const user = await prisma.user.create({ data: { email: `analytics-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@clipforge.test`, name: 'A', passwordHash: 'x' } });
    users.push(user.id);
    const project = await prisma.project.create({ data: { userId: user.id, name: 'Live', options: {} } });
    const clip = await prisma.clip.create({ data: { projectId: project.id, index: 0, start: 0, end: 31, title: 'c', hook: 'Ninguém esperava isso', transcript: 'fala', momentKind: 'story' } });
    const render = await prisma.renderJob.create({ data: { clipId: clip.id, spec: {}, status: 'COMPLETED', durationSec: 31.2 } });
    const account = await prisma.socialAccount.create({ data: { userId: user.id, platform, externalId: `UC-${user.id}`, name: 'Canal', tokens: sealKey(JSON.stringify({ accessToken: 't' })) } });
    const post = await prisma.socialPost.create({ data: { userId: user.id, clipId: clip.id, accountId: account.id, renderJobId: render.id, platform, title: 'Título', status: 'published', externalId, publishedAt: new Date(Date.now() - 5 * 86_400_000) } });
    return { user, post };
  }

  it('keeps the totals and one row a day, and reports what was won since', async () => {
    const { user, post } = await setup('youtube', 'vid-1');
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
      const url = new URL(raw);
      const json = url.host.startsWith('youtubeanalytics')
        ? { error: { code: 403, message: 'YouTube Analytics API has not been used in this project before or it is disabled.' } }
        : { items: [{ id: 'vid-1', snippet: { title: 'Título', publishedAt: post.publishedAt!.toISOString() }, contentDetails: { duration: 'PT31S' }, statistics: { viewCount: '900', likeCount: '90' } }] };
      return new Response(JSON.stringify(json), { status: 'error' in json ? 403 : 200 });
    }));
    const old = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() - 2 * 86_400_000));
    await prisma.socialPostDay.create({ data: { postId: post.id, day: old, views: 400, data: {} } });

    const r = await refreshPostStats({ userId: user.id });
    expect(r.read).toBe(1);
    expect(r.missing[0]!.why).toContain('has not been used');
    // Just read: nothing is due.
    expect((await refreshPostStats({ userId: user.id })).read).toBe(0);
    expect((await refreshPostStats({ userId: user.id, force: true })).read).toBe(1);
    expect(await prisma.socialPostDay.count({ where: { postId: post.id } })).toBe(2);

    const { rows } = await videoTable(user.id, { days: 30 });
    expect(rows[0]).toMatchObject({ post_id: post.id, duration_sec: 31, against_usual: 1, clip: { hook: 'Ninguém esperava isso', project: 'Live' }, metrics: { views: 900, likes: 90, engagement_pct: 10, views_last_24h: 500, views_last_7d: null } });

    for (const ref of [post.id, 'youtube:vid-1', 'https://youtu.be/vid-1']) {
      const v = await videoReport(user.id, ref);
      expect(v).toMatchObject({ post_id: post.id, clip: { transcript: 'fala' }, usual_on_this_platform: { videos: 1, views: 900 } });
      expect(v.missing.map((m) => m.what)).toContain('retention');
    }
    await expect(videoReport(user.id, 'nope')).rejects.toThrow(/No video found/);
  });

  it('finds the video a TikTok draft became', async () => {
    const { user, post } = await setup('tiktok', 'v_inbox_file~v2.1');
    const video = { id: '7300', create_time: Math.floor(Date.now() / 1000) - 86_400, duration: 31, share_url: 'https://www.tiktok.com/@me/video/7300?x=1', view_count: 50 };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { videos: [video], has_more: false }, error: { code: 'ok' } }))));
    await refreshPostStats({ userId: user.id });
    expect(await prisma.socialPost.findUnique({ where: { id: post.id } })).toMatchObject({ externalId: '7300', url: 'https://www.tiktok.com/@me/video/7300', views: 50 });
  });
});
