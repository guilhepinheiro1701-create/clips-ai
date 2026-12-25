/**
 * Competitors against a real database: following, two readings, the alert, the report and the owner's own footage.
 * Runs only with TEST_DATABASE_URL (a throwaway Postgres with the schema pushed).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
vi.mock('@/video/ytdlp', async (original) => ({ ...(await original<object>()), fetchRemoteMetadata: vi.fn() }));

describe.skipIf(!url)('following a channel', () => {
  let userId = '';
  let id = '';
  let db: typeof import('@/lib/db')['prisma'];
  let s: typeof import('@/rivals/service');
  const DAY = 86_400;
  const now = Math.floor(Date.now() / 1000);
  const entries = (hot: number) => [
    { id: '100', title: 'O demônio que o padre expulsou', channel: 'Canal X', timestamp: now - DAY, duration: 30, view_count: hot, like_count: 10 },
    ...[1, 2, 3, 4, 5].map((n) => ({ id: String(n), title: `Vídeo ${n} do padre`, channel: 'Canal X', timestamp: now - (5 + n) * DAY, duration: 40, view_count: 2000 + n })),
  ];
  const says = async (hot: number) => vi.mocked((await import('@/video/ytdlp')).fetchRemoteMetadata).mockResolvedValue({ entries: entries(hot) });

  beforeAll(async () => {
    db = (await import('@/lib/db')).prisma;
    s = await import('@/rivals/service');
    userId = (await db.user.create({ data: { email: `rivals-${Date.now()}@test.local`, name: 'T', passwordHash: 'x' } })).id;
  });
  afterAll(async () => { await db.user.delete({ where: { id: userId } }); });

  it('keeps the first reading without alerting', async () => {
    await says(1000);
    const card = await s.addRival(userId, { profile: 'https://www.tiktok.com/@canal.x', note: 'forte' });
    id = card.id;
    expect(card).toMatchObject({ name: 'Canal X', posts: 6, usualViews: 2003, note: 'forte', followers: null });
    // The same profile again is the same row.
    expect((await s.addRival(userId, { profile: '@canal.x', platform: 'tiktok' })).id).toBe(id);
    expect(await db.notification.count({ where: { userId } })).toBe(0);
  });

  it('tells once when a video takes off', async () => {
    await says(50_000);
    await expect(s.readRivals({ userId, all: true })).resolves.toEqual({ read: 1, failed: 0 });
    await s.readRivals({ userId, all: true });
    const news = await db.notification.findMany({ where: { userId } });
    expect(news).toHaveLength(1);
    expect(news[0]).toMatchObject({ kind: 'rival', title: 'Canal X emplacou um vídeo' });
  });

  it('reports the winner first, and calls no word a winner when every title has it', async () => {
    const r = await s.rivalReport(userId, 30);
    expect(r.videos[0]).toMatchObject({ videoId: '100', rival: 'Canal X' });
    expect(r.videos[0]!.outlier).toBeGreaterThan(20);
    expect(r.insights.words).toEqual([]);
    expect((await s.rivalDetail(userId, id, 30)).history).toHaveLength(1);
  });

  it('keeps the last numbers when the network refuses', async () => {
    vi.mocked((await import('@/video/ytdlp')).fetchRemoteMetadata).mockRejectedValue(new Error('The download failed: blocked'));
    await expect(s.readRivals({ userId, all: true })).resolves.toEqual({ read: 0, failed: 1 });
    const [card] = (await s.rivalReport(userId, 30)).rivals;
    expect(card).toMatchObject({ posts: 6, error: 'O TikTok não mostrou esse perfil agora. Motivo: blocked' });
  });

  it('finds where the owner already talks about it, and leaves out other words that contain it', async () => {
    const { findMoments, rivalBrief } = await import('@/rivals/study');
    const project = await db.project.create({ data: { userId, name: 'Podcast', options: {} } });
    const video = await db.video.create({ data: { projectId: project.id, originalName: 'a.mp4', mimeType: 'video/mp4' } });
    await db.transcript.create({ data: { videoId: video.id, provider: 't', segments: { create: [
      { index: 0, start: 10, end: 14, text: 'O PADRE entrou na sala' }, { index: 1, start: 20, end: 25, text: 'e expulsou o Demônio dali' }, { index: 2, start: 300, end: 305, text: 'a madre superiora, o compadre' },
    ] } } });
    await db.clip.create({ data: { projectId: project.id, index: 0, start: 5, end: 30, title: 'c' } });
    const found = await findMoments(userId, ['padre', 'demônio']);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ start_sec: 10, end_sec: 25, words: ['padre', 'demonio'], already_clipped: true });
    expect(await findMoments('someone-else', ['padre'])).toEqual([]);
    // A piece of a longer word is another word; a plural is not.
    expect(await findMoments(userId, ['madr', 'superior'])).toEqual([]);
    expect(await findMoments(userId, ['superiora', 'sala entrou'])).toHaveLength(1);
    // The same recording in a second project is one passage.
    const copy = await db.project.create({ data: { userId, name: 'Podcast (2)', options: {} } });
    const again = await db.video.create({ data: { projectId: copy.id, originalName: 'a.mp4', mimeType: 'video/mp4' } });
    await db.transcript.create({ data: { videoId: again.id, provider: 't', segments: { create: [{ index: 0, start: 10, end: 14, text: 'O PADRE entrou na sala' }, { index: 1, start: 20, end: 25, text: 'e expulsou o Demônio dali' }] } } });
    expect(await findMoments(userId, ['padre', 'demônio'])).toHaveLength(1);
    const brief = await rivalBrief(userId, 30);
    expect(brief.winning_now[0]!.my_moments).toHaveLength(1);
  });

  it('is nobody else\'s to see or remove', async () => {
    await expect(s.rivalDetail('someone-else', id, 30)).rejects.toThrow(/not found/);
    await expect(s.removeRival('someone-else', id)).rejects.toThrow(/not found/);
    await s.removeRival(userId, id);
    expect(await db.rivalVideo.count({ where: { rivalId: id } })).toBe(0);
  });
});
