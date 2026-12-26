/**
 * The metrics panel's data: the latest Viewx snapshot and ClipForge's
 * published posts (src/lib/metrics.ts).
 *
 * An open panel asks every second. So the answer carries a stamp of what it
 * was made from, a question with the same stamp gets no report back, and the
 * reports are kept until their stamp changes. While somebody watches, the
 * sources are read more often than their own tickers do (`watch`).
 */
import 'server-only';
import { prisma } from '@/lib/db';
import { metrics, type Metrics, type PostedVideo } from '@/lib/metrics';
import { tokensFor } from '@/social/service';
import { yt } from '@/rivals/read';
import { latestSnapshot, latestViewxId, syncViewx, viewxState } from '@/viewx/service';

const POSTS = 2000;
const live = (userId: string) => ({ userId, status: 'published' });

/** Changes whenever the report would: a new reading of Viewx, a new post, other views. The day turns the window. */
async function stampOf(userId: string): Promise<string> {
  const [id, posts] = await Promise.all([
    latestViewxId(),
    prisma.socialPost.aggregate({ where: live(userId), _count: true, _sum: { views: true }, _max: { updatedAt: true } }),
  ]);
  return [id ?? '-', posts._count, posts._sum.views ?? 0, posts._max.updatedAt?.getTime() ?? 0, new Date().toISOString().slice(0, 10)].join('.');
}

const kept = new Map<string, { stamp: string; report: Metrics }>();

async function make(userId: string, days: number): Promise<Metrics> {
  const [latest, rows] = await Promise.all([
    latestSnapshot(),
    prisma.socialPost.findMany({
      where: live(userId),
      orderBy: { publishedAt: 'desc' },
      take: POSTS,
      select: { id: true, platform: true, title: true, caption: true, url: true, views: true, publishedAt: true, clipId: true, clip: { select: { title: true } } },
    }),
  ]);
  const posts: PostedVideo[] = rows.map((p) => ({
    id: p.id,
    platform: p.platform,
    title: p.title || p.clip?.title || p.caption.split('\n')[0]!.slice(0, 120),
    url: p.url,
    views: p.views,
    publishedAt: p.publishedAt?.toISOString() ?? null,
    clipId: p.clipId,
  }));
  return metrics(latest?.data ?? null, posts, days);
}

/** The report and its stamp. With `known`, the stamp the caller has: `metrics` is null when nothing changed. */
export async function metricsNow(userId: string, days: number, known?: string): Promise<{ metrics: Metrics | null; stamp: string }> {
  const stamp = await stampOf(userId);
  if (known === stamp) return { metrics: null, stamp };
  const key = `${userId}:${days}`;
  const hit = kept.get(key);
  if (hit?.stamp === stamp) return { metrics: hit.report, stamp };
  const report = await make(userId, days);
  if (kept.size > 20) kept.clear();
  kept.set(key, { stamp, report });
  return { metrics: report, stamp };
}

export const metricsReport = async (userId: string, days: number): Promise<Metrics> => (await metricsNow(userId, days)).metrics!;

// --- While somebody watches ----------------------------------------------------

/** A read of 100 videos costs 2 of the day's 10,000 YouTube units: 120 for an hour of watching. */
const YOUTUBE_EVERY = 60_000;
/** Watching all day long stops here, so the uploads keep their share. */
const YOUTUBE_PER_DAY = 600;
const VIEWX_EVERY = 15 * 60_000;
const PAUSE = 10 * 60_000;

interface Watched { youtubeAt: number | null; next: number; day: string; reads: number; busy: boolean }
const watched = new Map<string, Watched>();
let viewxNext = 0;

/** The public counters of the newest videos, straight from YouTube. The full numbers keep their own pace (services/analytics.ts). */
export async function readYoutubeViews(userId: string): Promise<number> {
  const accounts = await prisma.socialAccount.findMany({ where: { userId, platform: 'youtube' } });
  let changed = 0;
  for (const account of accounts) {
    const posts = await prisma.socialPost.findMany({
      where: { accountId: account.id, status: 'published', externalId: { not: null } },
      orderBy: { publishedAt: 'desc' },
      take: 100,
      select: { id: true, externalId: true, views: true },
    });
    if (!posts.length) continue;
    const tokens = await tokensFor(account);
    const pages = [posts.slice(0, 50), posts.slice(50)].filter((p) => p.length);
    const answers = await Promise.all(pages.map((p) => yt<{ items?: Array<{ id: string; statistics?: { viewCount?: string } }> }>(tokens, 'videos', { part: 'statistics', id: p.map((x) => x.externalId!).join(',') })));
    const views = new Map(answers.flatMap((a) => a.items ?? []).map((v) => [v.id, Number(v.statistics?.viewCount)]));
    for (const p of posts) {
      const now = views.get(p.externalId!);
      if (now === undefined || !Number.isFinite(now) || now === p.views) continue;
      await prisma.socialPost.update({ where: { id: p.id }, data: { views: Math.min(2_147_483_647, now) } });
      changed++;
    }
  }
  return changed;
}

/** Called on every question of an open panel; reads again only what is due, and never makes the panel wait. */
export function watch(userId: string, now = Date.now()): void {
  const day = new Date(now).toISOString().slice(0, 10);
  const w = watched.get(userId) ?? { youtubeAt: null, next: 0, day, reads: 0, busy: false };
  watched.set(userId, w);
  if (w.day !== day) Object.assign(w, { day, reads: 0 });
  if (!w.busy && now >= w.next && w.reads < YOUTUBE_PER_DAY) {
    Object.assign(w, { busy: true, next: now + YOUTUBE_EVERY, reads: w.reads + 1 });
    void readYoutubeViews(userId)
      .then(() => { w.youtubeAt = Date.now(); })
      .catch((err: Error) => { w.next = Date.now() + PAUSE; console.warn('[metrics] YouTube views not read:', err.message); })
      .finally(() => { w.busy = false; });
  }
  if (now >= viewxNext) {
    viewxNext = now + VIEWX_EVERY;
    void viewxState()
      .then((s) => (s.lastSyncAt && now - Date.parse(s.lastSyncAt) >= VIEWX_EVERY ? syncViewx() : undefined))
      .catch((err: Error) => console.warn('[metrics] Viewx not read:', err.message));
  }
}

/** When YouTube's counters were last read for an open panel. */
export const youtubeReadAt = (userId: string): string | null => {
  const at = watched.get(userId)?.youtubeAt;
  return at ? new Date(at).toISOString() : null;
};
