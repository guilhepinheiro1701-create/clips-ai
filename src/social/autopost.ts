/**
 * The posting modes at work (rules in src/lib/autopost.ts). Every two minutes
 * the clips the mode lets through get the next free times of the week ahead,
 * as ordinary scheduled posts: they show in Agenda, and the owner can move or
 * cancel any of them.
 *
 * A clip that ever had a post on a network, even a cancelled one, is never
 * scheduled there again by itself: a cancelled post is the owner saying no.
 * Clips waiting for a fix, with an open note or archived never go out.
 */
import 'server-only';
import { campaignByName } from '@/features/plan/plan-posts';
import { winningPost } from '@/lib/post-style';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { LONGEST, NETWORKS, assign, cleanAutopost, paceOf, type AutopostSettings, type Candidate, type Network, type Slot } from '@/lib/autopost';
import { renderingService } from '@/services/rendering';
import type { ReviewTexts } from './review';
import { ACTIVE, createPosts } from './service';

const key = (userId: string) => `autopost:${userId}`;
const skipKey = (userId: string) => `autopost:skips:${userId}`;
/** Marks a post the mode queued, so changing the mode can take it back. */
const AUTO = { path: ['auto'], equals: true };

async function read<T>(k: string): Promise<T | null> {
  const raw = (await prisma.appSetting.findUnique({ where: { key: k } }))?.value;
  try { return raw ? (JSON.parse(raw) as T) : null; } catch { return null; }
}
const write = (k: string, v: unknown) => prisma.appSetting.upsert({ where: { key: k }, create: { key: k, value: JSON.stringify(v) }, update: { value: JSON.stringify(v) } });

export const autopostSettings = async (userId: string) => cleanAutopost(await read<AutopostSettings>(key(userId)));

interface Ready extends Candidate { title: string; texts: Record<Network, { title: string; caption: string; hashtags: string[]; privacy: string | null; options: Record<string, unknown> }> }

/** What the mode would let out now, best first, and what holds the rest back. */
async function ready(userId: string, s: AutopostSettings) {
  const accounts = await prisma.socialAccount.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  const accountOf = new Map(accounts.map((a) => [a.platform, a.id] as const).reverse());
  const on = s.platforms.filter((p) => accountOf.has(p));
  if (s.mode === 'manual') return { accountOf, on, list: [] as Ready[], skips: {} as Record<string, string> };
  const skips = (await read<Record<string, string>>(skipKey(userId))) ?? {};
  const since = s.mode === 'free' && !s.includeOld && s.since ? new Date(s.since) : new Date(0);
  const approved = { review: { is: { status: 'approved' } } };
  const clips = await prisma.clip.findMany({
    where: {
      project: { userId },
      renderJobs: { some: { status: 'COMPLETED', outputKey: { not: null } } },
      ...(s.mode === 'approved'
        ? approved
        : { OR: [approved, { AND: [{ OR: [{ review: null }, { review: { is: { status: 'pending', notes: { none: { status: 'open' } } } } }] }, { renderJobs: { some: { status: 'COMPLETED' as const, finishedAt: { gte: since } } } }] }] }),
    },
    select: {
      id: true, title: true, description: true, hashtags: true, projectId: true, createdAt: true, project: { select: { name: true } },
      score: { select: { total: true } }, review: { select: { status: true, texts: true, updatedAt: true } }, posts: { select: { platform: true } },
      renderJobs: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, durationSec: true } },
    },
    take: 500,
  });
  const isApproved = (c: (typeof clips)[number]) => c.review?.status === 'approved';
  const list = clips
    // A clip being rendered again is about to change: wait for the new one.
    .filter((c) => c.renderJobs[0]?.status === 'COMPLETED' && (isApproved(c) || (c.score?.total ?? 100) >= s.minScore))
    .sort((a, b) => Number(isApproved(b)) - Number(isApproved(a)) || (isApproved(a) ? a.review!.updatedAt.getTime() - b.review!.updatedAt.getTime() : (b.score?.total ?? 0) - (a.score?.total ?? 0)))
    .map((c): Ready => {
      const reviewed = (c.review?.texts ?? {}) as ReviewTexts;
      const had = new Set(c.posts.map((p) => p.platform));
      const texts = Object.fromEntries(s.platforms.map((p) => {
        const t = reviewed[p] ?? (p === 'facebook' ? reviewed.instagram : undefined);
        const privacy = p === 'youtube' ? (t?.privacy ?? 'public') : p === 'tiktok' ? (t?.privacy ?? s.tiktokPrivacy) : null;
        return [p, { ...(t ? { title: t.title || c.title, caption: t.caption, hashtags: t.hashtags } : winningPost(p, { title: c.title, caption: c.description ?? '', hashtags: c.hashtags }, campaignByName(c.project.name))), privacy, options: { auto: true, ...(p === 'youtube' && t?.categoryId ? { categoryId: t.categoryId } : {}), ...(t?.poll?.length ? { poll: t.poll } : {}) } }];
      })) as unknown as Ready['texts'];
      return {
        clipId: c.id, title: c.title, group: c.projectId, texts,
        platforms: on.filter((p) => !had.has(p) && !skips[`${c.id}:${p}`] && c.renderJobs[0]!.durationSec <= LONGEST[p]),
      };
    })
    .filter((c) => c.platforms.length > 0);
  return { accountOf, on, list, skips };
}

async function taken(userId: string, withAuto: boolean) {
  const rows = await prisma.socialPost.findMany({
    where: { userId, status: { in: ACTIVE }, scheduledAt: { gte: new Date(Date.now() - 86_400_000) }, ...(withAuto ? {} : { NOT: { status: 'scheduled', options: AUTO } }) },
    select: { platform: true, scheduledAt: true, clip: { select: { projectId: true } } },
  });
  return rows.map((r) => ({ platform: r.platform, at: r.scheduledAt.getTime(), group: r.clip?.projectId }));
}

/** How many posts a day each network takes from these accounts now, by what its last videos got. */
export async function paces(userId: string): Promise<Record<Network, ReturnType<typeof paceOf>>> {
  const now = Date.now();
  const rows = await prisma.socialPost.findMany({
    where: { userId, status: 'published', publishedAt: { gte: new Date(now - 30 * 86_400_000) }, views: { not: null } },
    orderBy: { publishedAt: 'desc' },
    select: { platform: true, publishedAt: true, views: true },
    take: 400,
  });
  const posts = rows.map((r) => ({ platform: r.platform, at: r.publishedAt!.getTime(), views: r.views }));
  return Object.fromEntries(NETWORKS.map((p) => [p, paceOf(p, posts, now)])) as Record<Network, ReturnType<typeof paceOf>>;
}
const mostOf = (pace: Awaited<ReturnType<typeof paces>>) => Object.fromEntries(NETWORKS.map((p) => [p, pace[p].most])) as Record<Network, number>;

async function fill(userId: string): Promise<void> {
  const s = await autopostSettings(userId);
  if (s.mode === 'manual') return;
  const { accountOf, on, list, skips } = await ready(userId, s);
  const slots = assign(list, await taken(userId, true), { times: s.times, platforms: on }, Date.now(), mostOf(await paces(userId)));
  const byClip = new Map(list.map((c) => [c.clipId, c]));
  // The same clip at the same time goes as one, so the phone tells of it once.
  const groups = new Map<string, Slot[]>();
  for (const x of slots) groups.set(`${x.clipId}@${x.at}`, [...(groups.get(`${x.clipId}@${x.at}`) ?? []), x]);
  let failed = false;
  for (const group of groups.values()) {
    // Settings changed meanwhile: that change fills the week again itself.
    if (JSON.stringify(await autopostSettings(userId)) !== JSON.stringify(s)) return;
    const clip = byClip.get(group[0]!.clipId)!;
    const post = (some: Slot[]) => createPosts(userId, { clipId: clip.clipId, scheduleAt: new Date(some[0]!.at), targets: some.map((x) => ({ accountId: accountOf.get(x.platform)!, ...clip.texts[x.platform] })) });
    try {
      await post(group);
    } catch {
      for (const x of group) {
        await post([x]).catch((err: Error) => { skips[`${x.clipId}:${x.platform}`] = err.message.slice(0, 200); failed = true; });
      }
    }
  }
  if (failed) await write(skipKey(userId), Object.fromEntries(Object.entries(skips).slice(-300)));
  const placed = new Set(slots.map((x) => x.clipId)).size;
  if (s.mode === 'free' && s.autoRender && on.length) await renderNext(userId, s, list.length - placed);
}

/** One more clip of a new project, best first, when nothing waits and the machine is free. */
async function renderNext(userId: string, s: AutopostSettings, waiting: number) {
  if (waiting > 0) return;
  const busy = (await prisma.renderJob.count({ where: { status: { in: ['PENDING', 'RUNNING'] } } })) + (await prisma.job.count({ where: { status: { in: ['PENDING', 'RUNNING'] } } }));
  if (busy) return;
  const next = await prisma.clip.findFirst({
    where: { project: { userId }, createdAt: { gte: new Date(s.since ?? Date.now()) }, renderJobs: { none: {} }, review: null, posts: { none: {} }, ...(s.minScore ? { score: { is: { total: { gte: s.minScore } } } } : {}) },
    orderBy: { score: { total: 'desc' } },
    select: { id: true },
  });
  if (next) await renderingService.enqueue(next.id).catch((err: Error) => console.warn('[autopost] render:', err.message));
}

// One pass at a time: two would give the same slot to two clips.
// Kept on the process: the ticker and the API route are separate bundles.
const lock = globalThis as unknown as { __autopost?: Promise<unknown> };
const alone = <T>(work: () => Promise<T>): Promise<T> => {
  const next = (lock.__autopost ?? Promise.resolve()).then(work, work);
  lock.__autopost = next.catch(() => {});
  return next;
};

export async function saveAutopost(userId: string, change: Partial<AutopostSettings>) {
  const old = await autopostSettings(userId);
  const next = cleanAutopost({ ...old, ...change });
  if (next.mode !== 'manual' && !next.platforms.length) throw errors.validation('Escolha pelo menos uma rede.');
  if (next.mode !== old.mode) next.since = next.mode === 'manual' ? null : new Date().toISOString();
  await alone(async () => {
    await write(key(userId), next);
    await prisma.appSetting.deleteMany({ where: { key: skipKey(userId) } });
    // What the old settings queued and has not started is planned again under the new ones.
    await prisma.socialPost.deleteMany({ where: { userId, status: 'scheduled', startedAt: null, scheduledAt: { gt: new Date(Date.now() + 5 * 60_000) }, options: AUTO } });
    await fill(userId);
  });
  return autopostState(userId);
}

/** The settings, and what they do or (with `trial`) would do. */
export async function autopostState(userId: string, trial?: Partial<AutopostSettings>) {
  const saved = await autopostSettings(userId);
  const s = trial ? cleanAutopost({ ...saved, ...trial, since: trial.mode && trial.mode !== saved.mode ? new Date().toISOString() : saved.since }) : saved;
  const { on, list, skips, accountOf } = await ready(userId, s);
  const pace = await paces(userId);
  const plan = trial ? assign(list, await taken(userId, false), { times: s.times, platforms: on }, Date.now(), mostOf(pace)) : [];
  const [queued, approved, pending] = await Promise.all([
    prisma.socialPost.findMany({ where: { userId, status: 'scheduled', options: AUTO }, orderBy: { scheduledAt: 'asc' }, select: { id: true, platform: true, scheduledAt: true, clipId: true, title: true, clip: { select: { title: true } } } }),
    prisma.reviewItem.count({ where: { userId, status: 'approved' } }),
    prisma.reviewItem.count({ where: { userId, status: 'pending' } }),
  ]);
  const titles = new Map(list.map((c) => [c.clipId, c.title]));
  return {
    settings: s,
    connected: [...accountOf.keys()],
    /** Posts a day each network takes now; held: its last videos hardly got shown, so fewer go out until one takes off. */
    pace,
    /** Clips let through that still wait for a free time. */
    waiting: list.length,
    review: { approved, pending },
    next: trial
      ? plan.map((x) => ({ postId: null, clipId: x.clipId, title: titles.get(x.clipId) ?? '', platform: x.platform as string, at: new Date(x.at).toISOString() }))
      : queued.map((p) => ({ postId: p.id, clipId: p.clipId, title: p.clip?.title ?? p.title, platform: p.platform, at: p.scheduledAt.toISOString() })),
    skipped: Object.entries(skips).slice(-20).map(([k, why]) => ({ clipId: k.split(':')[0]!, platform: k.split(':')[1]!, why })),
  };
}

let timer: NodeJS.Timeout | null = null;
export function startAutopostTicker(intervalMs = 120_000): void {
  if (timer) return;
  timer = setInterval(() => {
    void prisma.appSetting
      .findMany({ where: { key: { startsWith: 'autopost:' }, NOT: { key: { startsWith: 'autopost:skips:' } } }, select: { key: true } })
      .then((rows) => rows.forEach((r) => void alone(() => fill(r.key.slice('autopost:'.length))).catch((err: Error) => console.warn('[autopost]', err.message))))
      .catch(() => {});
  }, intervalMs);
  timer.unref?.();
}
