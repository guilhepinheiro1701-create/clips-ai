/**
 * How the posts are doing, from the platforms' own APIs (src/social/insights).
 *
 * refreshPostStats keeps every published post's totals in SocialPost.stats and
 * one row a day in SocialPostDay, so growth can be seen even on platforms that
 * only tell today's total. The reports read those, and ask the platform live
 * for what is not kept (retention, traffic, audience, comments).
 */
import 'server-only';
import { Prisma, type SocialAccount } from '@prisma/client';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { engagement, median, heat, patterns, stoppedAt, type AnalysedVideo, type Pattern } from '@/lib/analytics';
import { linkKey } from '@/lib/metrics';
import { request } from '@/social/http';
import { metricGuide } from '@/social/metric-guides';
import { appConfig, CONNECTORS, INSIGHTS, tokensFor } from '@/social/service';
import { isPlatform, PLATFORMS, type Platform, type Tokens } from '@/social/types';
import { queryYoutube, type YoutubeQuery } from '@/social/insights/youtube';
import type { Missing, VideoStats } from '@/social/insights/types';

const HOUR = 3600_000;
const WINDOW_MS = 180 * 24 * HOUR;
const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const whoOf = (a: SocialAccount) => ({ externalId: a.externalId, handle: a.handle });
const platformOf = (a: { platform: string }) => a.platform as Platform;

/** New posts move fast and are read often; old ones once a day. */
export function statsDue(publishedAt: Date, viewsAt: Date | null, now = new Date()): boolean {
  if (!viewsAt) return true;
  const age = now.getTime() - publishedAt.getTime();
  return now.getTime() - viewsAt.getTime() >= (age < 3 * 24 * HOUR ? 2 : age < 14 * 24 * HOUR ? 6 : 24) * HOUR - 5 * 60_000;
}

async function keep(postId: string, s: VideoStats, now: Date) {
  const views = s.views === null ? null : Math.min(2_147_483_647, Math.round(s.views));
  const { likes, comments, shares, saves, reach, follows, watchTimeSec } = s;
  const data = { likes, comments, shares, saves, reach, follows, watchTimeSec };
  const day = dayOf(now);
  await prisma.$transaction([
    prisma.socialPost.update({ where: { id: postId }, data: { stats: s as unknown as Prisma.InputJsonValue, viewsAt: now, ...(views !== null ? { views } : {}) } }),
    prisma.socialPostDay.upsert({ where: { postId_day: { postId, day } }, create: { postId, day, views, data }, update: { views, data } }),
  ]);
}

/**
 * The video a TikTok draft became. A draft goes to the TikTok inbox and the
 * owner publishes it there, so ClipForge never hears the video's id: it is the
 * one video of the same length published since, when there is exactly one.
 */
export function matchDraft(post: { publishedAt: Date; durationSec: number }, videos: VideoStats[], taken: Set<string>): VideoStats | null {
  const from = post.publishedAt.getTime() - HOUR;
  const found = videos.filter((v) => !taken.has(v.videoId) && v.durationSec !== null && v.publishedAt && Math.abs(v.durationSec - post.durationSec) <= 1 && Date.parse(v.publishedAt) >= from && Date.parse(v.publishedAt) <= from + 30 * 24 * HOUR);
  return found.length === 1 ? found[0]! : null;
}

async function linkDrafts(account: SocialAccount, tokens: Tokens): Promise<void> {
  const posts = await prisma.socialPost.findMany({ where: { accountId: account.id, status: 'published', publishedAt: { gte: new Date(Date.now() - 45 * 24 * HOUR) } }, select: { id: true, externalId: true, publishedAt: true, renderJobId: true } });
  const drafts = posts.filter((p) => p.externalId && !/^\d+$/.test(p.externalId) && p.renderJobId);
  if (!drafts.length) return;
  const renders = new Map((await prisma.renderJob.findMany({ where: { id: { in: drafts.map((d) => d.renderJobId!) } }, select: { id: true, durationSec: true } })).map((r) => [r.id, r.durationSec]));
  const { videos } = await INSIGHTS.tiktok.recent(tokens, whoOf(account), 100);
  const taken = new Set(posts.map((p) => p.externalId!).filter((id) => /^\d+$/.test(id ?? '')));
  // Two drafts of one length could each claim the other's video: leave those alone.
  const same = (d: (typeof drafts)[number]) => drafts.filter((o) => Math.abs((renders.get(o.renderJobId!) ?? 0) - (renders.get(d.renderJobId!) ?? 0)) <= 2).length > 1;
  for (const d of drafts) {
    const durationSec = renders.get(d.renderJobId!);
    if (!durationSec || !d.publishedAt || same(d)) continue;
    const video = matchDraft({ publishedAt: d.publishedAt, durationSec }, videos, taken);
    if (!video) continue;
    taken.add(video.videoId);
    await prisma.socialPost.update({ where: { id: d.id }, data: { externalId: video.videoId, url: video.url } });
  }
}

/** Accounts whose platform refused lately, left alone for an hour by the ticker. */
const resting = new Map<string, number>();

/** Read the platforms again for posts whose numbers are old. `force` reads all of them now. */
export async function refreshPostStats(o: { userId?: string; platform?: Platform; force?: boolean; ids?: string[] } = {}): Promise<{ read: number; missing: Array<Missing & { platform: string }> }> {
  const accounts = await prisma.socialAccount.findMany({ where: { ...(o.userId ? { userId: o.userId } : {}), ...(o.platform ? { platform: o.platform } : {}) } });
  const missing: Array<Missing & { platform: string }> = [];
  let read = 0;
  await Promise.all(accounts.filter(isKnown).map(async (account) => {
    if (!o.force && (resting.get(account.id) ?? 0) > Date.now()) return;
    try {
      const tokens = await tokensFor(account);
      if (account.platform === 'tiktok') await linkDrafts(account, tokens);
      const now = new Date();
      const posts = (await prisma.socialPost.findMany({
        where: { accountId: account.id, status: 'published', externalId: { not: null }, publishedAt: { gte: new Date(Date.now() - WINDOW_MS) }, ...(o.ids ? { id: { in: o.ids } } : {}) },
        orderBy: { publishedAt: 'desc' },
        select: { id: true, externalId: true, publishedAt: true, viewsAt: true },
      })).filter((p) => o.force || statsDue(p.publishedAt!, p.viewsAt, now)).slice(0, 300);
      if (!posts.length) return;
      const batch = await INSIGHTS[platformOf(account)].videos(tokens, whoOf(account), posts.map((p) => p.externalId!));
      missing.push(...batch.missing.map((m) => ({ platform: account.platform, ...m })));
      const byId = new Map(batch.videos.map((v) => [v.videoId, v]));
      for (const p of posts) {
        const s = byId.get(p.externalId!);
        if (!s) continue;
        await keep(p.id, s, now);
        read++;
      }
    } catch (err) {
      resting.set(account.id, Date.now() + HOUR);
      missing.push({ platform: account.platform, what: 'all numbers', why: (err as Error).message });
      console.warn(`[analytics] ${account.platform} numbers not refreshed:`, (err as Error).message);
    }
  }));
  return { read, missing };
}
const isKnown = (a: { platform: string }) => isPlatform(a.platform);

// --- What may be read ---------------------------------------------------------

/** Per account: which numbers it may read, and the permission that opens each of the others. */
export async function analyticsAccess(userId: string) {
  const accounts = (await prisma.socialAccount.findMany({ where: { userId } })).filter(isKnown);
  const connected = await Promise.all(accounts.map(async (account) => {
    const p = platformOf(account);
    const base = { platform: p, account: account.handle ?? account.name };
    try {
      const tokens = await tokensFor(account);
      const granted = await grantedScopes(p, tokens);
      const scopes = Object.entries(INSIGHTS[p].scopes).map(([scope, opens]) => ({ permission: scope, opens, granted: granted.has(scope) }));
      let problem: string | null = null;
      // The permission can be there while the API itself is switched off in Google Cloud.
      if (p === 'youtube' && scopes[0]!.granted) {
        const day = new Date().toISOString().slice(0, 10);
        problem = await queryYoutube(tokens, { metrics: 'views', startDate: day, endDate: day }).then(() => null, (err: Error) => err.message);
      }
      const missing = scopes.filter((s) => !s.granted).map((s) => s.permission);
      return { ...base, ready: !missing.length && !problem, permissions: scopes, problem, ...(missing.length ? { how: metricGuide(p, missing) } : {}) };
    } catch (err) {
      return { ...base, ready: false, permissions: [], problem: (err as Error).message };
    }
  }));
  return { accounts: connected, not_connected: PLATFORMS.filter((p) => !accounts.some((a) => a.platform === p)) };
}

export async function grantedScopes(p: Platform, tokens: Tokens): Promise<Set<string>> {
  if (p === 'youtube') {
    const { data } = await request<{ scope?: string }>('https://oauth2.googleapis.com/tokeninfo', { form: { access_token: tokens.accessToken } });
    return new Set((data.scope ?? '').split(' '));
  }
  if (p === 'tiktok') {
    const headers = { authorization: `Bearer ${tokens.accessToken}` };
    const tries: Array<[string, Promise<unknown>]> = [
      ['video.list', request('https://open.tiktokapis.com/v2/video/list/?fields=id', { headers, json: { max_count: 1 } })],
      ['user.info.stats', request('https://open.tiktokapis.com/v2/user/info/?fields=follower_count', { headers })],
    ];
    const results = await Promise.allSettled(tries.map(([, t]) => t));
    return new Set(tries.filter((_, i) => results[i]!.status === 'fulfilled').map(([scope]) => scope));
  }
  const cfg = await appConfig(p);
  const q = new URLSearchParams({ input_token: tokens.accessToken, access_token: `${cfg?.clientId}|${cfg?.clientSecret}` });
  const { data } = await request<{ data?: { scopes?: string[] } }>(`https://graph.facebook.com/v25.0/debug_token?${q}`);
  return new Set(data.data?.scopes ?? []);
}

// --- Reports --------------------------------------------------------------------

const postInclude = {
  account: { select: { handle: true, name: true } },
  clip: { select: { id: true, title: true, hook: true, momentKind: true, transcript: true, aspectRatio: true, start: true, end: true, project: { select: { id: true, name: true } }, score: { select: { total: true, factors: true, highlights: true } } } },
  statsDays: { orderBy: { day: 'asc' as const }, select: { day: true, views: true, data: true } },
};
type PostRow = Prisma.SocialPostGetPayload<{ include: typeof postInclude }>;

/** Views won in the last `days`, when a reading that old exists. */
export function gained(days: Array<{ day: string; views: number | null }>, now: number | null, span: number, at = new Date()): number | null {
  if (now === null) return null;
  const limit = dayOf(new Date(at.getTime() - span * 24 * HOUR));
  const old = days.filter((d) => d.day <= limit && d.views !== null).at(-1);
  return old ? now - old.views! : null;
}

function rowOf(p: PostRow, durationSec: number | null) {
  const s = (p.stats ?? {}) as Partial<VideoStats>;
  const views = s.views ?? p.views;
  const length = s.durationSec ?? durationSec;
  const m = { views: views ?? null, reach: s.reach ?? null, likes: s.likes ?? null, comments: s.comments ?? null, shares: s.shares ?? null, saves: s.saves ?? null, reposts: s.reposts ?? null, follows: s.follows ?? null, watch_time_sec: s.watchTimeSec ?? null, avg_watch_sec: s.avgWatchSec ?? null, avg_watch_pct: s.avgWatchPct ?? (s.avgWatchSec && length ? Math.round((s.avgWatchSec / length) * 1000) / 10 : null), skip_rate_pct: s.skipRatePct ?? null };
  return {
    post_id: p.id as string | null,
    video_id: p.externalId,
    platform: p.platform,
    account: p.account?.handle ?? p.account?.name ?? null,
    title: p.title || s.title || p.clip?.title || p.caption.split('\n')[0]!.slice(0, 120),
    url: p.url ?? s.url ?? null,
    published_at: s.publishedAt ?? p.publishedAt?.toISOString() ?? null,
    duration_sec: length,
    metrics: { ...m, engagement_pct: engagement(m), views_last_24h: gained(p.statsDays, m.views, 1), views_last_7d: gained(p.statsDays, m.views, 7) } as Record<string, number | null>,
    against_usual: null as number | null,
    stopped_at: stoppedAt(m.views, s.publishedAt ?? p.publishedAt?.toISOString() ?? null),
    hashtags: p.hashtags,
    clip: p.clip && { clip_id: p.clip.id, hook: p.clip.hook || null, kind: p.clip.momentKind, ai_score: p.clip.score ? Math.round(p.clip.score.total) : null, project: p.clip.project.name },
    read_at: p.viewsAt?.toISOString() ?? null,
  };
}
export type AnalyticsRow = ReturnType<typeof rowOf>;

async function postRows(userId: string, where: Prisma.SocialPostWhereInput): Promise<AnalyticsRow[]> {
  const posts = await prisma.socialPost.findMany({ where: { userId, status: 'published', ...where }, orderBy: { publishedAt: 'desc' }, take: 1000, include: postInclude });
  const renders = new Map((await prisma.renderJob.findMany({ where: { id: { in: posts.map((p) => p.renderJobId).filter((id): id is string => Boolean(id)) } }, select: { id: true, durationSec: true } })).map((r) => [r.id, r.durationSec]));
  return posts.map((p) => rowOf(p, renders.get(p.renderJobId ?? '') || null));
}

/** Every video with its numbers. `outside` adds the ones the accounts posted without ClipForge, read live. */
export async function videoTable(userId: string, o: { days: number; platform?: Platform; outside?: boolean; refresh?: boolean }) {
  const refreshed = o.refresh ? await refreshPostStats({ userId, platform: o.platform, force: true }) : null;
  const since = o.days > 0 ? new Date(Date.now() - o.days * 24 * HOUR) : null;
  const rows = await postRows(userId, { ...(o.platform ? { platform: o.platform } : {}), ...(since ? { publishedAt: { gte: since } } : {}) });
  const missing: Array<Missing & { platform: string }> = [...(refreshed?.missing ?? [])];
  if (o.outside) {
    const have = new Set((await prisma.socialPost.findMany({ where: { userId, status: 'published', externalId: { not: null } }, select: { platform: true, externalId: true } })).map((p) => `${p.platform}:${p.externalId}`));
    const accounts = (await prisma.socialAccount.findMany({ where: { userId, ...(o.platform ? { platform: o.platform } : {}) } })).filter(isKnown);
    await Promise.all(accounts.map(async (a) => {
      try {
        const batch = await INSIGHTS[platformOf(a)].recent(await tokensFor(a), whoOf(a), 100);
        missing.push(...batch.missing.map((m) => ({ platform: a.platform, ...m })));
        for (const v of batch.videos) if (!have.has(`${a.platform}:${v.videoId}`) && (!since || (v.publishedAt && Date.parse(v.publishedAt) >= since.getTime()))) rows.push(outsideRow(a, v));
      } catch (err) {
        missing.push({ platform: a.platform, what: 'videos posted outside ClipForge', why: (err as Error).message });
      }
    }));
  }
  for (const p of new Set(rows.map((r) => r.platform))) {
    const same = rows.filter((r) => r.platform === p);
    const usual = median(same.map((r) => r.metrics.views).filter((v): v is number => v !== null));
    if (usual) for (const r of same) r.against_usual = r.metrics.views === null ? null : Math.round((r.metrics.views! / usual) * 100) / 100;
  }
  return { rows, missing: unique(missing) };
}
const unique = <T,>(list: T[]) => [...new Map(list.map((x) => [JSON.stringify(x), x])).values()];

function outsideRow(a: SocialAccount, v: VideoStats): AnalyticsRow {
  const m = { views: v.views, reach: v.reach, likes: v.likes, comments: v.comments, shares: v.shares, saves: v.saves, reposts: v.reposts, follows: v.follows, watch_time_sec: v.watchTimeSec, avg_watch_sec: v.avgWatchSec, avg_watch_pct: v.avgWatchPct, skip_rate_pct: v.skipRatePct };
  return {
    post_id: null, video_id: v.videoId, platform: a.platform, account: a.handle ?? a.name, title: v.title || (v.caption ?? '').split('\n')[0]!.slice(0, 120), url: v.url, published_at: v.publishedAt, duration_sec: v.durationSec,
    metrics: { ...m, engagement_pct: engagement(m), views_last_24h: null, views_last_7d: null }, against_usual: null, stopped_at: stoppedAt(v.views, v.publishedAt), hashtags: (v.caption ?? '').match(/#[\p{L}\p{N}_]+/gu) ?? [], clip: null, read_at: new Date().toISOString(),
  };
}

/** The post, account and video a reference names: a post id, a link, or "platform:videoId". */
async function find(userId: string, ref: string) {
  const key = linkKey(ref);
  const named = ref.match(/^(youtube|tiktok|instagram|facebook):(.+)$/);
  const platform = named?.[1] ?? key?.match(/^(youtube|tiktok):/)?.[1];
  const id = named?.[2] ?? key?.match(/^(?:youtube|tiktok):(.+)$/)?.[1] ?? ref.match(/facebook\.com\/reel\/(\d+)/)?.[1];
  let post = await prisma.socialPost.findFirst({ where: { userId, OR: [{ id: ref }, { url: ref }, ...(id ? [{ externalId: id, ...(platform ? { platform } : {}) }] : [])] }, include: postInclude });
  if (!post && /instagram\.com/.test(ref) && key) post = await prisma.socialPost.findFirst({ where: { userId, platform: 'instagram', url: { contains: key.split(':')[1]! } }, include: postInclude });
  if (post && post.status !== 'published') throw errors.validation('That post is not published yet, so it has no numbers.');
  const where = post ? { id: post.accountId ?? '' } : { platform: platform ?? (/facebook/.test(ref) ? 'facebook' : '') };
  const accounts = await prisma.socialAccount.findMany({ where: { userId, ...where } });
  const videoId = post?.externalId ?? id;
  if (!accounts.length || !videoId) throw errors.validation(post ? "The post's account is no longer connected." : 'No video found for that. Give a post_id from list_video_analytics, the video link, or "platform:video_id".');
  return { post, account: accounts[0]!, videoId };
}

/** Everything known about one video. */
export async function videoReport(userId: string, ref: string) {
  const { post, account, videoId } = await find(userId, ref);
  const reader = INSIGHTS[platformOf(account)];
  const tokens = await tokensFor(account);
  const batch = await reader.videos(tokens, whoOf(account), [videoId]);
  const video = batch.videos[0];
  if (!video) throw errors.validation(account.platform === 'tiktok' && !/^\d+$/.test(videoId) ? 'This went to the TikTok inbox as a draft, and ClipForge could not tell which published video it became. Use the video link instead.' : 'The platform no longer has this video.');
  if (post) await keep(post.id, video, new Date());
  const detail = await reader.detail(tokens, whoOf(account), video);
  const row = post ? (await postRows(userId, { id: post.id }))[0]! : outsideRow(account, video);
  const usual = await usualOf(userId, account.platform);
  return {
    ...row,
    caption: video.caption ?? post?.caption ?? null,
    privacy: video.privacy,
    usual_on_this_platform: usual,
    against_usual: usual.views && video.views !== null ? Math.round((video.views / usual.views) * 100) / 100 : null,
    platform_numbers: video.native,
    ...detail.parts,
    history: post ? post.statsDays.map((d) => ({ day: d.day, views: d.views, ...(d.data as object) })) : [],
    clip: post?.clip ? { ...row.clip, score_factors: post.clip.score?.factors ?? null, score_reasons: post.clip.score?.highlights ?? [], transcript: post.clip.transcript } : null,
    missing: [...batch.missing, ...detail.missing],
  };
}

/** The median video of the platform, to judge one against. */
async function usualOf(userId: string, platform: string) {
  const rows = await postRows(userId, { platform });
  const names = ['views', 'reach', 'likes', 'comments', 'shares', 'saves', 'avg_watch_sec', 'avg_watch_pct', 'skip_rate_pct', 'engagement_pct'] as const;
  return { videos: rows.length, ...Object.fromEntries(names.map((n) => [n, median(rows.map((r) => r.metrics[n]).filter((v): v is number => typeof v === 'number'))])) } as { videos: number; views: number | null };
}

export async function channelReport(userId: string, platform: Platform | undefined, days: number) {
  const accounts = (await prisma.socialAccount.findMany({ where: { userId, ...(platform ? { platform } : {}) } })).filter(isKnown);
  if (!accounts.length) throw errors.validation('No connected account on that platform. Connect it in Ajustes, Redes sociais.');
  return Promise.all(accounts.map(async (a) => {
    const base = { platform: a.platform, account: a.handle ?? a.name, days };
    try {
      const r = await INSIGHTS[platformOf(a)].account(await tokensFor(a), whoOf(a), days);
      return { ...base, ...r.parts, missing: r.missing };
    } catch (err) {
      return { ...base, missing: [{ what: 'everything', why: (err as Error).message }] };
    }
  }));
}

export async function videoComments(userId: string, ref: string, limit: number) {
  const { account, videoId } = await find(userId, ref);
  const read = INSIGHTS[platformOf(account)].comments;
  if (!read) throw errors.validation(`${CONNECTORS[platformOf(account)].label} gives apps no way to read comments.`);
  try {
    return { platform: account.platform, video_id: videoId, comments: await read(await tokensFor(account), whoOf(account), videoId, limit) };
  } catch (err) {
    throw errors.validation((err as Error).message);
  }
}

export async function videoPatterns(userId: string, o: { by: Pattern; metric: string; days: number; platform?: Platform }) {
  const list = await analysed(userId, o);
  return { by: o.by, metric: o.metric, days: o.days, videos: list.filter((v) => typeof v.metrics[o.metric] === 'number').length, groups: patterns(list, o.by, o.metric) };
}

/** Which weekday and time of day did best. */
export async function postingHeat(userId: string, o: { metric: string; days: number; platform?: Platform }) {
  return { metric: o.metric, days: o.days, ...heat(await analysed(userId, o), o.metric) };
}

async function analysed(userId: string, o: { days: number; platform?: Platform }): Promise<AnalysedVideo[]> {
  const { rows } = await videoTable(userId, o);
  return rows.map((r) => ({ platform: r.platform, publishedAt: r.published_at, durationSec: r.duration_sec, hashtags: r.hashtags, project: r.clip?.project ?? null, momentKind: r.clip?.kind ?? null, hook: r.clip?.hook ?? null, score: r.clip?.ai_score ?? null, metrics: r.metrics }));
}

export async function youtubeQuery(userId: string, q: YoutubeQuery) {
  const account = await prisma.socialAccount.findFirst({ where: { userId, platform: 'youtube' } });
  if (!account) throw errors.validation('No YouTube channel is connected.');
  try {
    return { rows: await queryYoutube(await tokensFor(account), q) };
  } catch (err) {
    throw errors.validation((err as Error).message);
  }
}
