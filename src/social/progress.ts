/**
 * Progress: keeps YouTube view counts of published posts fresh, and tells
 * the owner's phone (src/services/push.ts) about goals reached and how the
 * day went, so the slow early weeks of a channel still show movement.
 *
 * - Views: every published YouTube post of the last 60 days, refreshed at
 *   most every 2 hours (videos.list, 1 quota unit per 50 videos).
 * - Goals: total YouTube views, views of one video, posts published, and days
 *   in a row with at least one post. Each is announced once (pushState.sent).
 * - Daily summary: once a day after SUMMARY_AT local time.
 *
 * Only owners who set a phone topic get goals and summaries.
 */
import 'server-only';
import { NotificationLevel, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { notificationService } from '@/services/notifications';
import { push } from '@/services/push';
import { tokensFor, CONNECTORS } from './service';
import { videoViews } from './youtube';
import { isPlatform } from './types';

/** The owner's clock: days and the summary hour are counted here. */
const TZ = 'America/Sao_Paulo';
/** Local time ("HH:MM") after which the day's summary goes out. */
const SUMMARY_AT = '21:30';
const VIEWS_MAX_AGE_MS = 2 * 3600 * 1000;
const VIEWS_WINDOW_MS = 60 * 24 * 3600 * 1000;

const TOTAL_VIEW_GOALS = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000];
const VIDEO_VIEW_GOALS = [1_000, 10_000, 100_000, 1_000_000];
const POST_GOALS = [10, 25, 50, 100, 250, 500, 1_000];
const STREAK_GOALS = [3, 7, 14, 30, 60, 100];

/** Rotated in the daily summary: true things about how clip channels grow. */
const NUDGES = [
  'Canal de cortes cresce em degrau: semanas paradas e um corte que estoura. Quem posta todo dia está lá quando o degrau vem.',
  'O algoritmo testa cada vídeo com gente nova. Mais vídeos bons = mais bilhetes na loteria.',
  'Os primeiros 30 dias são os mais lentos. A maioria desiste aqui; o ranking fica com quem não desiste.',
  'Um corte com gancho forte nos 2 primeiros segundos vale mais que três medianos.',
  'Compare você com você mesmo de semana passada, não com o topo do ranking.',
  'Views de Shorts às vezes chegam dias depois do post. Vídeo parado hoje pode explodir amanhã.',
  'Constância > perfeição. O vídeo postado sempre ganha do vídeo perfeito na gaveta.',
];

interface PushState {
  sent: string[];
  summaryDay?: string;
  /** Total YouTube views when the last summary went out. */
  summaryViews?: number;
}

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const num = new Intl.NumberFormat('pt-BR');

/** "YYYY-MM-DD" in the owner's time zone. */
export const localDay = (d: Date) => dayFmt.format(d);
const localTime = (d: Date) => timeFmt.format(d);

/** Days in a row, ending today (or yesterday, while today is still open), with a published post. */
export function streak(days: Set<string>, now: Date): { length: number; start: string | null } {
  const step = (d: Date) => new Date(d.getTime() - 24 * 3600 * 1000);
  let cursor = days.has(localDay(now)) ? now : step(now);
  let length = 0;
  let start: string | null = null;
  while (days.has(localDay(cursor))) {
    length++;
    start = localDay(cursor);
    cursor = step(cursor);
  }
  return { length, start };
}

async function refreshViews(): Promise<void> {
  const accounts = await prisma.socialAccount.findMany({ where: { platform: 'youtube' } });
  for (const account of accounts) {
    const stale = await prisma.socialPost.findMany({
      where: {
        accountId: account.id,
        status: 'published',
        externalId: { not: null },
        publishedAt: { gte: new Date(Date.now() - VIEWS_WINDOW_MS) },
        OR: [{ viewsAt: null }, { viewsAt: { lt: new Date(Date.now() - VIEWS_MAX_AGE_MS) } }],
      },
      select: { id: true, externalId: true },
    });
    if (!stale.length) continue;
    try {
      const tokens = await tokensFor(account);
      for (let i = 0; i < stale.length; i += 50) {
        const batch = stale.slice(i, i + 50);
        const views = await videoViews(tokens, batch.map((p) => p.externalId!));
        const now = new Date();
        for (const p of batch) {
          const n = views.get(p.externalId!);
          if (n !== undefined) await prisma.socialPost.update({ where: { id: p.id }, data: { views: n, viewsAt: now } });
        }
      }
    } catch (err) {
      console.warn('[progress] views not refreshed:', (err as Error).message);
    }
  }
}

interface Snapshot {
  totalViews: number;
  posts: Array<{ id: string; platform: string; title: string; caption: string; views: number | null; url: string | null; publishedAt: Date | null }>;
  publishedCount: number;
  days: Set<string>;
}

async function snapshot(userId: string): Promise<Snapshot> {
  const [views, posts, publishedCount, dates] = await Promise.all([
    prisma.socialPost.aggregate({ where: { userId, platform: 'youtube', status: 'published' }, _sum: { views: true } }),
    prisma.socialPost.findMany({
      where: { userId, status: 'published', views: { not: null } },
      select: { id: true, platform: true, title: true, caption: true, views: true, url: true, publishedAt: true },
    }),
    prisma.socialPost.count({ where: { userId, status: 'published' } }),
    prisma.socialPost.findMany({
      where: { userId, status: 'published', publishedAt: { gte: new Date(Date.now() - 400 * 24 * 3600 * 1000) } },
      select: { publishedAt: true },
    }),
  ]);
  return {
    totalViews: views._sum.views ?? 0,
    posts,
    publishedCount,
    days: new Set(dates.map((d) => localDay(d.publishedAt!))),
  };
}

interface Goal {
  key: string;
  title: string;
  body: string;
  click?: string | null;
}

function goalsReached(s: Snapshot, now: Date): Goal[] {
  const goals: Goal[] = [];
  const top = (list: number[], value: number) => list.filter((g) => value >= g);

  for (const g of top(TOTAL_VIEW_GOALS, s.totalViews)) {
    goals.push({ key: `total:${g}`, title: `Meta: ${num.format(g)} views no YouTube`, body: `O canal passou de ${num.format(g)} views somando os Shorts. Total agora: ${num.format(s.totalViews)}.` });
  }
  for (const p of s.posts) {
    for (const g of top(VIDEO_VIEW_GOALS, p.views ?? 0)) {
      const what = (p.title || p.caption).split('\n')[0].slice(0, 100);
      goals.push({ key: `video:${p.id}:${g}`, title: `Um corte passou de ${num.format(g)} views`, body: `${what} — ${num.format(p.views ?? 0)} views.`, click: p.url });
    }
  }
  for (const g of top(POST_GOALS, s.publishedCount)) {
    goals.push({ key: `posts:${g}`, title: `Meta: ${num.format(g)} posts publicados`, body: `${num.format(s.publishedCount)} vídeos no ar somando as redes. Cada um é mais uma chance de estourar.` });
  }
  const run = streak(s.days, now);
  for (const g of top(STREAK_GOALS, run.length)) {
    goals.push({ key: `streak:${g}:${run.start}`, title: `${g} dias seguidos postando`, body: `Sequência de ${run.length} dias com post no ar. Não quebra a corrente!` });
  }
  return goals;
}

async function dailySummary(userId: string, s: Snapshot, state: PushState, now: Date): Promise<void> {
  const today = localDay(now);
  const tomorrow = localDay(new Date(now.getTime() + 24 * 3600 * 1000));
  const [recent, upcoming] = await Promise.all([
    prisma.socialPost.findMany({
      where: { userId, updatedAt: { gte: new Date(now.getTime() - 36 * 3600 * 1000) }, status: { in: ['published', 'failed'] } },
      select: { platform: true, status: true, publishedAt: true, updatedAt: true },
    }),
    prisma.socialPost.findMany({
      where: { userId, status: 'scheduled', scheduledAt: { lte: new Date(now.getTime() + 48 * 3600 * 1000) } },
      select: { scheduledAt: true },
    }),
  ]);
  const published = recent.filter((p) => p.status === 'published' && p.publishedAt && localDay(p.publishedAt) === today);
  const failed = recent.filter((p) => p.status === 'failed' && localDay(p.updatedAt) === today).length;
  const scheduledTomorrow = upcoming.filter((p) => localDay(p.scheduledAt) === tomorrow).length;

  const byPlatform = new Map<string, number>();
  for (const p of published) byPlatform.set(p.platform, (byPlatform.get(p.platform) ?? 0) + 1);
  const label = (p: string) => (isPlatform(p) ? CONNECTORS[p].label.split(' ')[0] : p);

  const lines: string[] = [];
  if (byPlatform.size) lines.push([...byPlatform].map(([p, n]) => `${label(p)} ${n}`).join(' · '));
  if (state.summaryViews !== undefined) {
    const gained = Math.max(0, s.totalViews - state.summaryViews);
    lines.push(`+${num.format(gained)} views no YouTube desde ontem (total ${num.format(s.totalViews)})`);
  } else if (s.totalViews) {
    lines.push(`${num.format(s.totalViews)} views no YouTube no total`);
  }
  if (failed) lines.push(`${failed} ${failed === 1 ? 'post falhou' : 'posts falharam'} hoje: veja em Postagens`);
  lines.push(scheduledTomorrow ? `Amanhã: ${scheduledTomorrow} agendados` : 'Amanhã: nada agendado ainda');
  const run = streak(s.days, now);
  if (run.length >= 2) lines.push(`${run.length} dias seguidos postando`);
  const dayIndex = Math.floor(now.getTime() / (24 * 3600 * 1000));
  lines.push('', NUDGES[dayIndex % NUDGES.length]);

  const title = published.length
    ? `Resumo do dia: ${published.length} ${published.length === 1 ? 'post' : 'posts'} no ar`
    : 'Resumo do dia: nenhum post hoje';
  const body = lines.join('\n');
  await notificationService.notify({ userId, kind: 'daily', level: NotificationLevel.INFO, title, body, href: '/post' });
  await push(userId, { title, body, tags: [published.length ? 'bar_chart' : 'hourglass'], priority: 3 });
}

async function runFor(userId: string, rawState: Prisma.JsonValue | null, now: Date): Promise<void> {
  const fresh = rawState === null;
  const state: PushState = { sent: [], ...((rawState as Partial<PushState> | null) ?? {}) };
  const sent = new Set(state.sent);
  const s = await snapshot(userId);

  const reached = goalsReached(s, now).filter((g) => !sent.has(g.key));
  // A newly set-up phone starts from what is already true, without a burst of old news.
  if (!fresh) {
    // Several steps of one kind at once (e.g. 1k and 5k views): only the highest is worth a message.
    const kind = (k: string) => k.split(':').slice(0, k.startsWith('video:') ? 2 : 1).join(':');
    const latest = new Map<string, Goal>();
    for (const g of reached) latest.set(kind(g.key), g);
    for (const g of latest.values()) {
      await notificationService.notify({ userId, kind: 'goal', data: { url: g.click }, level: NotificationLevel.SUCCESS, title: g.title, body: g.body, href: '/post' });
      await push(userId, { title: g.title, body: g.body, click: g.click, tags: ['trophy'], priority: 4 });
    }
  }
  for (const g of reached) sent.add(g.key);
  state.sent = [...sent].slice(-2000);

  const today = localDay(now);
  if (fresh) {
    state.summaryDay ??= localTime(now) >= SUMMARY_AT ? today : undefined;
  } else if (state.summaryDay !== today && localTime(now) >= SUMMARY_AT) {
    await dailySummary(userId, s, state, now);
    state.summaryDay = today;
    state.summaryViews = s.totalViews;
  }
  state.summaryViews ??= s.totalViews;

  await prisma.userSettings.update({ where: { userId }, data: { pushState: state as unknown as Prisma.InputJsonValue } });
}

let running: Promise<void> | null = null;

export function progressTick(): Promise<void> {
  running ??= (async () => {
    try {
      await refreshViews();
      const owners = await prisma.userSettings.findMany({ where: { OR: [{ pushUrl: { not: null } }, { appSeenAt: { gte: new Date(Date.now() - 14 * 24 * 3600_000) } }] }, select: { userId: true, pushState: true } });
      const now = new Date();
      for (const o of owners) await runFor(o.userId, o.pushState, now);
    } catch (err) {
      console.warn('[progress] tick failed:', (err as Error).message);
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

let timer: NodeJS.Timeout | null = null;

export function startProgressTicker(intervalMs = 10 * 60_000): void {
  if (timer) return;
  setTimeout(() => void progressTick(), 60_000).unref?.();
  timer = setInterval(() => void progressTick(), intervalMs);
  timer.unref?.();
}
