/**
 * Concorrentes: the channels the owner follows on YouTube, TikTok and
 * Instagram, read every few hours, and what they teach. Reading is in
 * read.ts, the arithmetic in lib/rivals/math.ts.
 */
import 'server-only';
import type { Prisma, Rival, RivalVideo } from '@prisma/client';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { addDay, addReading, checkTitle, gainedIn, insights, rate, terms, tookOff, usualViews, weigh, words } from '@/lib/rivals/math';
import { median } from '@/lib/analytics';
import { RIVAL_PLATFORMS, type HistoryDay, type Mine, type RatedVideo, type Reading, type Research, type RivalCard, type RivalDetail, type RivalPlatform, type RivalReport, type RivalVideoRow, type TitleCheck } from '@/lib/rivals/types';
import { videoTable } from '@/services/analytics';
import { notificationService } from '@/services/notifications';
import { tokensFor } from '@/social/service';
import { isoSeconds } from '@/social/insights/youtube';
import { count } from '@/social/insights/types';
import { parseProfile, profileUrl, readRival, subscribers, yt, ytChannels, ytThumb, ytVideos, VIDEOS, type Login, type Read } from './read';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A channel is read again after this long; one that failed is tried sooner. */
const EVERY_H = 6;
const RETRY_H = 1;
const MOST = 60;
const NETWORK: Record<RivalPlatform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram' };

type Row = Rival & { videos: RivalVideo[] };
const platformOf = (r: Pick<Rival, 'platform'>) => r.platform as RivalPlatform;
const historyOf = (r: Pick<Rival, 'history'>) => (Array.isArray(r.history) ? r.history : []) as unknown as HistoryDay[];
const asJson = (v: unknown) => v as Prisma.InputJsonValue;

const plain = (v: RivalVideo): RivalVideoRow => ({
  videoId: v.videoId, url: v.url, title: v.title, tags: v.tags, thumbnailUrl: v.thumbnailUrl, publishedAt: v.publishedAt?.toISOString() ?? null, durationSec: v.durationSec,
  views: v.views, likes: v.likes, comments: v.comments, shares: v.shares, reads: (Array.isArray(v.reads) ? v.reads : []) as unknown as Reading[],
});

/** Instagram and TikTok keep other sites from showing their pictures, so those go through ClipForge. */
const picture = (r: Rival, url: string | null, video?: string) =>
  url && r.platform !== 'youtube' ? `/api/rivals/${r.id}/picture${video ? `?video=${encodeURIComponent(video)}` : ''}` : url;

/** The owner's own login on a network, or null. */
export async function loginFor(userId: string, platform: RivalPlatform): Promise<Login | null> {
  if (platform === 'tiktok') return null;
  const account = await prisma.socialAccount.findFirst({ where: { userId, platform }, orderBy: { createdAt: 'asc' } });
  return account && { tokens: await tokensFor(account), externalId: account.externalId };
}

// --- Reading ------------------------------------------------------------------

/** Keep a reading. Returns the videos that took off and were not told yet. */
async function keep(rival: Rival, read: Read, now = new Date()): Promise<RatedVideo[]> {
  const before = new Map((await prisma.rivalVideo.findMany({ where: { rivalId: rival.id, videoId: { in: read.videos.map((v) => v.videoId) } } })).map((v) => [v.videoId, v]));
  const rows = read.videos.map((v) => ({ ...v, reads: addReading(before.has(v.videoId) ? plain(before.get(v.videoId)!).reads : [], v.views, now) }));
  const usual = usualViews(rows, now);
  const who = { id: rival.id, name: read.channel.name, platform: platformOf(rival) };
  const hot = rows.map((v) => rate(v, usual, who, now)).filter((v) => tookOff(v, now) && !before.get(v.videoId)?.alertedAt);
  const told = new Set(hot.map((v) => v.videoId));
  const c = read.channel;
  await prisma.$transaction([
    ...rows.map((v) => {
      const data = { url: v.url, title: v.title, tags: v.tags, thumbnailUrl: v.thumbnailUrl, publishedAt: v.publishedAt ? new Date(v.publishedAt) : null, durationSec: v.durationSec, views: v.views, likes: v.likes, comments: v.comments, shares: v.shares, reads: asJson(v.reads), ...(told.has(v.videoId) ? { alertedAt: now } : {}) };
      return prisma.rivalVideo.upsert({ where: { rivalId_videoId: { rivalId: rival.id, videoId: v.videoId } }, create: { rivalId: rival.id, videoId: v.videoId, ...data }, update: data });
    }),
    prisma.rivalVideo.deleteMany({ where: { rivalId: rival.id, publishedAt: { lt: new Date(now.getTime() - 365 * DAY) }, videoId: { notIn: rows.map((v) => v.videoId) } } }),
    prisma.rival.update({
      where: { id: rival.id },
      data: {
        handle: c.handle, name: c.name, avatarUrl: c.avatarUrl, followers: c.followers, totalViews: c.totalViews, videoCount: c.videoCount, readAt: now, triedAt: now, error: null,
        history: asJson(addDay(historyOf(rival), { day: now.toISOString().slice(0, 10), followers: c.followers, views: c.totalViews, videos: c.videoCount })),
      },
    }),
  ]);
  // The first reading only says how things stood before the owner followed.
  return rival.readAt ? hot : [];
}

const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });

async function readOne(rival: Rival, login: Login | null): Promise<boolean> {
  try {
    const hot = await keep(rival, await readRival(platformOf(rival), rival.platform === 'youtube' ? rival.externalId : rival.handle, login));
    if (rival.alerts) for (const v of hot.sort((a, b) => b.outlier! - a.outlier!).slice(0, 3)) {
      await notificationService.notify({
        userId: rival.userId, kind: 'rival', data: { platform: rival.platform, url: v.url },
        title: `${v.rival} emplacou um vídeo`, body: `“${v.title.slice(0, 120)}”: ${compact.format(v.views!)} views, ${v.outlier!.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}x o normal do canal no ${NETWORK[platformOf(rival)]}.`, href: `/rivals?rival=${rival.id}`,
      });
    }
    return true;
  } catch (err) {
    // The owner may have stopped following while it was read.
    await prisma.rival.updateMany({ where: { id: rival.id }, data: { triedAt: new Date(), error: (err as Error).message.slice(0, 300) } });
    return false;
  }
}

const reading = globalThis as unknown as { __rivalsReading?: Promise<{ read: number; failed: number }> };

/** Read the channels that are due, or all of the owner's. One pass at a time, one channel after the other. */
export function readRivals(o: { userId?: string; all?: boolean } = {}): Promise<{ read: number; failed: number }> {
  return (reading.__rivalsReading ??= (async () => {
    const now = Date.now();
    const due = (await prisma.rival.findMany({ where: o.userId ? { userId: o.userId } : {}, orderBy: { triedAt: { sort: 'asc', nulls: 'first' } } }))
      .filter((r) => o.all || !r.triedAt || now - r.triedAt.getTime() >= (r.error ? RETRY_H : EVERY_H) * HOUR);
    const logins = new Map<string, Promise<Login | null>>();
    let read = 0;
    for (const r of due) {
      const key = `${r.userId}:${r.platform}`;
      if (!logins.has(key)) logins.set(key, loginFor(r.userId, platformOf(r)).catch(() => null));
      if (await readOne(r, await logins.get(key)!)) read++;
    }
    return { read, failed: due.length - read };
  })().finally(() => { reading.__rivalsReading = undefined; }));
}

let timer: NodeJS.Timeout | null = null;
export function startRivalsTicker(checkEveryMs = 15 * 60_000): void {
  if (timer) return;
  const tick = () => void readRivals().catch((err: Error) => console.warn('[rivals] reading failed:', err.message));
  setTimeout(tick, 90_000).unref?.();
  timer = setInterval(tick, checkEveryMs);
  timer.unref?.();
}

// --- The list -----------------------------------------------------------------

export async function addRival(userId: string, input: { profile: string; platform?: RivalPlatform; note?: string }): Promise<RivalCard> {
  const wanted = parseProfile(input.profile, input.platform);
  if (!wanted) throw errors.validation('Cole o link do perfil no YouTube, TikTok ou Instagram, ou escolha a rede e escreva o @.');
  if ((await prisma.rival.count({ where: { userId } })) >= MOST) throw errors.validation(`Dá para seguir até ${MOST} canais. Tire um da lista para pôr outro.`);
  let read: Read;
  try {
    read = await readRival(wanted.platform, wanted.handle, await loginFor(userId, wanted.platform));
  } catch (err) {
    throw errors.validation((err as Error).message);
  }
  const { externalId, handle, name } = read.channel;
  const key = { userId, platform: wanted.platform, externalId };
  const rival = await prisma.rival.upsert({ where: { userId_platform_externalId: key }, create: { ...key, handle, name, note: input.note ?? '' }, update: input.note === undefined ? {} : { note: input.note } });
  await keep(rival, read);
  return card(await one(userId, rival.id), 30);
}

const withVideos = { videos: { orderBy: { publishedAt: { sort: 'desc', nulls: 'last' } }, take: 200 } } satisfies Prisma.RivalInclude;

async function one(userId: string, id: string): Promise<Row> {
  const rival = await prisma.rival.findFirst({ where: { id, userId }, include: withVideos });
  if (!rival) throw errors.notFound('Competitor');
  return rival;
}

export async function updateRival(userId: string, id: string, change: { note?: string; alerts?: boolean }): Promise<RivalCard> {
  await one(userId, id);
  await prisma.rival.update({ where: { id }, data: change });
  return card(await one(userId, id), 30);
}

export async function removeRival(userId: string, id: string): Promise<void> {
  if (!(await prisma.rival.deleteMany({ where: { id, userId } })).count) throw errors.notFound('Competitor');
}

/** Every video of a channel, each against its own usual. */
function rated(r: Row, now = new Date()): RatedVideo[] {
  const rows = r.videos.map(plain);
  // The usual is the recent one: a channel that grew is not judged by its first year.
  const usual = usualViews(rows.slice(0, VIDEOS), now);
  return rows.map((v) => ({ ...rate(v, usual, { id: r.id, name: r.name, platform: platformOf(r) }, now), thumbnailUrl: picture(r, v.thumbnailUrl, v.videoId) }));
}
const within = (days: number, now = Date.now()) => (v: { publishedAt: string | null }) => v.publishedAt !== null && now - Date.parse(v.publishedAt) <= days * DAY;
const byOutlier = (a: RatedVideo, b: RatedVideo) => (b.outlier ?? -1) - (a.outlier ?? -1) || (b.views ?? 0) - (a.views ?? 0);

function card(r: Row, days: number, list = rated(r)): RivalCard {
  const recent = list.filter(within(days));
  const oldest = list.at(-1)?.publishedAt;
  // Only the newest videos are read: a channel that posts a lot fills them before the window ends.
  const span = Math.min(days, oldest && list.length >= VIDEOS ? Math.max(1, (Date.now() - Date.parse(oldest)) / DAY) : days);
  return {
    id: r.id, platform: platformOf(r), handle: r.handle, name: r.name, url: profileUrl(r.platform, r.handle, r.externalId), avatarUrl: picture(r, r.avatarUrl),
    followers: r.followers, totalViews: r.totalViews, videoCount: r.videoCount, followersGained: gainedIn(historyOf(r), 'followers', days), viewsGained: gainedIn(historyOf(r), 'views', days),
    note: r.note, alerts: r.alerts, readAt: r.readAt?.toISOString() ?? null, error: r.error,
    posts: recent.length, postsPerWeek: r.readAt ? Math.round((recent.length / span) * 70) / 10 : null, usualViews: usualViews(r.videos.slice(0, VIDEOS).map(plain)), best: [...recent].sort(byOutlier)[0] ?? null,
  };
}

/** The owner's own side, from the posts ClipForge knows. */
async function mySide(userId: string, days: number): Promise<{ mine: Mine[]; titles: string[] }> {
  const { rows } = await videoTable(userId, { days });
  const mine = RIVAL_PLATFORMS.flatMap((platform) => {
    const own = rows.filter((r) => r.platform === platform);
    return own.length ? [{ platform, posts: own.length, postsPerWeek: Math.round((own.length / days) * 70) / 10, usualViews: median(own.flatMap((r) => r.metrics.views ?? [])) }] : [];
  });
  return { mine, titles: rows.map((r) => r.title) };
}

export async function rivalReport(userId: string, days = 30): Promise<RivalReport> {
  const [rows, own, accounts] = await Promise.all([
    prisma.rival.findMany({ where: { userId }, include: withVideos, orderBy: { createdAt: 'asc' } }), mySide(userId, days),
    prisma.socialAccount.findMany({ where: { userId }, select: { platform: true } }),
  ]);
  const lists = rows.map((r) => ({ r, list: rated(r) }));
  const videos = lists.flatMap(({ list }) => list.filter(within(days))).sort(byOutlier);
  const used = new Set(own.titles.flatMap(terms));
  const has = (p: string) => accounts.some((a) => a.platform === p);
  // Meta's answer to an app without the permission: (#10).
  const refused = rows.some((r) => r.platform === 'instagram' && /#10\)|instagram_manage_insights/.test(r.error ?? ''));
  return {
    days,
    rivals: lists.map(({ r, list }) => card(r, days, list)).sort((a, b) => (b.usualViews ?? -1) - (a.usualViews ?? -1)),
    videos: videos.slice(0, 120),
    insights: insights(videos),
    gaps: words(videos, 60).filter((w) => w.againstUsual >= 1.5 && !used.has(w.label)).slice(0, 10),
    mine: own.mine,
    networks: [
      { platform: 'youtube', ready: has('youtube'), why: has('youtube') ? null : 'Conecte a sua conta do YouTube em Ajustes.' },
      { platform: 'instagram', ready: has('instagram') && !refused, why: refused ? 'A Meta recusou a leitura: falta a permissão instagram_manage_insights. Abra Ajustes › Redes sociais › Liberar métricas.' : has('instagram') ? 'Só contas Comercial ou Criador aparecem, e o app da Meta precisa da permissão instagram_manage_insights (Liberar métricas).' : 'Conecte a sua conta do Instagram em Ajustes.' },
      { platform: 'tiktok', ready: true, why: 'Sem API para isso: ClipForge lê a página pública, e o TikTok pode recusar.' },
    ],
    lastReadAt: rows.map((r) => r.readAt?.toISOString()).filter((x): x is string => Boolean(x)).sort().at(-1) ?? null,
  };
}

export async function rivalDetail(userId: string, id: string, days = 30): Promise<RivalDetail> {
  const r = await one(userId, id);
  const list = rated(r);
  const recent = list.filter(within(days));
  return { days, rival: card(r, days, list), history: historyOf(r).slice(-days), videos: recent.sort(byOutlier), insights: insights(recent) };
}

export async function scoreTitles(userId: string, titles: string[]): Promise<TitleCheck[]> {
  const rows = await prisma.rival.findMany({ where: { userId }, include: withVideos });
  const winning = words(rows.flatMap((r) => rated(r).filter(within(90))), 60);
  return titles.map((t) => checkTitle(t, winning)).sort((a, b) => b.score - a.score);
}

/** The picture's address on its own network, for the route that passes it on. */
export async function pictureUrl(userId: string, id: string, videoId: string | null): Promise<string | null> {
  if (videoId === null) return (await prisma.rival.findFirst({ where: { id, userId }, select: { avatarUrl: true } }))?.avatarUrl ?? null;
  return (await prisma.rivalVideo.findFirst({ where: { rivalId: id, videoId, rival: { userId } }, select: { thumbnailUrl: true } }))?.thumbnailUrl ?? null;
}

// --- A subject ------------------------------------------------------------------

/** Kept a day: a search costs 100 of the 10,000 units YouTube gives a project per day. */
const searches = new Map<string, Research>();

/** What YouTube completes the words with, which is what people type. An extra: without it the rest still stands. */
async function suggestionsFor(query: string): Promise<string[]> {
  try {
    const res = await fetch(`https://suggestqueries.google.com/complete/search?${new URLSearchParams({ client: 'firefox', ds: 'yt', hl: 'pt', gl: 'BR', oe: 'utf-8', q: query })}`, { signal: AbortSignal.timeout(6_000) });
    const list = ((await res.json()) as [string, unknown[]])[1];
    return Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string' && s !== query).slice(0, 12) : [];
  } catch {
    return [];
  }
}

export async function research(userId: string, input: { query: string; days?: number; shorts?: boolean }): Promise<Research> {
  const query = input.query.trim().toLowerCase();
  const days = input.days ?? 90;
  const key = JSON.stringify([userId, query, days, input.shorts]);
  const kept = searches.get(key);
  if (kept && Date.now() - Date.parse(kept.readAt) < DAY) return follow(userId, kept);
  const login = await loginFor(userId, 'youtube').catch((err: Error) => { throw errors.validation(err.message); });
  if (!login) throw errors.validation('A pesquisa usa o YouTube: conecte a sua conta do YouTube em Ajustes.');
  try {
    const [found, suggestions] = await Promise.all([
      yt<{ items?: Array<{ id?: { videoId?: string } }> }>(login.tokens, 'search', {
        part: 'snippet', type: 'video', q: query, maxResults: 50, regionCode: 'BR', relevanceLanguage: 'pt', publishedAfter: new Date(Date.now() - days * DAY).toISOString(), ...(input.shorts ? { videoDuration: 'short' } : {}),
      }),
      suggestionsFor(query),
    ]);
    const raw = await ytVideos(login.tokens, (found.items ?? []).flatMap((i) => i.id?.videoId ?? []));
    const ids = [...new Set(raw.flatMap((v) => v.snippet?.channelId ?? []))];
    const channels = new Map((ids.length ? await ytChannels(login.tokens, { id: ids.slice(0, 50).join(',') }) : []).map((c) => [c.id, c]));
    const videos: Research['videos'] = raw.flatMap((v) => {
      const views = count(v.statistics?.viewCount);
      const publishedAt = v.snippet?.publishedAt;
      if (views === null || !publishedAt) return [];
      const channelId = v.snippet?.channelId ?? '';
      const subs = subscribers(channels.get(channelId));
      return [{
        videoId: v.id, url: `https://www.youtube.com/watch?v=${v.id}`, title: v.snippet?.title ?? '', thumbnailUrl: ytThumb(v.snippet?.thumbnails), channel: v.snippet?.channelTitle ?? '', channelId, subscribers: subs, views, publishedAt,
        durationSec: isoSeconds(v.contentDetails?.duration), viewsPerDay: Math.round(views / Math.max(1, (Date.now() - Date.parse(publishedAt)) / DAY)), viewsPerSubscriber: subs ? Math.round((views / subs) * 100) / 100 : null,
      }];
    }).sort((a, b) => b.viewsPerDay - a.viewsPerDay);
    const w = weigh(videos);
    const by = new Map<string, Research['channels'][number]>();
    for (const v of videos) {
      const c = by.get(v.channelId) ?? { channelId: v.channelId, name: v.channel, subscribers: v.subscribers, videos: 0, views: 0, followed: false };
      by.set(v.channelId, { ...c, videos: c.videos + 1, views: c.views + v.views });
    }
    const usual = w.medianViewsPerDay || null;
    const answer: Research = {
      query, days, ...w, suggestions, videos, words: words(videos.map((v) => ({ title: v.title, outlier: usual ? v.viewsPerDay / usual : null })), 15),
      channels: [...by.values()].sort((a, b) => b.videos - a.videos || b.views - a.views).slice(0, 15), readAt: new Date().toISOString(),
    };
    if (searches.size > 200) searches.delete(searches.keys().next().value!);
    searches.set(key, answer);
    return follow(userId, answer);
  } catch (err) {
    const message = (err as Error).message;
    throw errors.validation(/quota/i.test(message) ? 'A cota de hoje do YouTube acabou. Ela volta de madrugada (meia-noite na Califórnia).' : message);
  }
}

async function follow(userId: string, r: Research): Promise<Research> {
  const mine = new Set((await prisma.rival.findMany({ where: { userId, platform: 'youtube' }, select: { externalId: true } })).map((x) => x.externalId));
  return { ...r, channels: r.channels.map((c) => ({ ...c, followed: mine.has(c.channelId) })) };
}
