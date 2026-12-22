/**
 * Viewx answers in its own shapes, and they change when Viewx ships. These
 * readers turn each answer into src/lib/viewx/types.ts and tolerate missing or
 * renamed fields: a field that is not there becomes null or zero, never a
 * crash, and the raw answer is kept next to the snapshot for anything new.
 *
 * Field names were read off viewx.com.br's public pages and its public API
 * answers (campaigns.list, leaderboard.getPeriodRankingsOptimized) in
 * December 2026; the account answers follow the names its web app reads.
 */
import type {
  ViewxAccount,
  ViewxBoard,
  ViewxCampaign,
  ViewxDay,
  ViewxEarning,
  ViewxRankRow,
  ViewxSubmission,
  ViewxWithdrawal,
} from '@/lib/viewx/types';

type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const o = (v: unknown): Obj => (isObj(v) ? v : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The first value that is a finite number (numeric strings too). */
export function num(...values: unknown[]): number | null {
  for (const v of values) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}

export function text(...values: unknown[]): string | null {
  for (const v of values) if (typeof v === 'string' && v.trim() !== '') return v;
  return null;
}

const date = (...values: unknown[]) => {
  for (const v of values) {
    if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) return new Date(v).toISOString();
    if (typeof v === 'number' && v > 1e11) return new Date(v).toISOString();
  }
  return null;
};

/** A list wherever Viewx put it: the answer itself, or items/page/rankings/... */
export function listOf(v: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(v)) return v;
  const x = o(v);
  for (const k of [...keys, 'items', 'page', 'data', 'results', 'rows', 'list']) if (Array.isArray(x[k])) return x[k] as unknown[];
  return [];
}

// --- Campaigns --------------------------------------------------------------

export function campaign(raw: unknown, joinedIds: Set<string> = new Set()): ViewxCampaign | null {
  const c = o(raw);
  const id = text(c.id, c._id);
  const slug = text(c.slug);
  if (!id || !slug) return null;
  const payout = o(c.payoutModel);
  const model = text(payout.model, c.paymentModel) ?? 'LEADERBOARD';
  const board = o(payout.leaderboard);
  const cpm = o(payout.cpm);
  const req = o(c.requirements);
  const period = o(c.activePeriod);
  const budget = o(c.budget);
  const mentions = [
    ...arr(req.mentions).map((m) => text(o(m).handle)),
    text(o(req.mention).handle),
  ].filter((m): m is string => Boolean(m));
  return {
    id,
    slug,
    name: text(c.customDisplayName, c.name) ?? slug,
    image: text(c.image),
    status: text(c.status) ?? 'unknown',
    type: text(c.type) ?? 'clips',
    startDate: date(c.startDate) ?? '',
    endDate: date(c.endDate) ?? '',
    timezone: text(c.timezone),
    model,
    prizes: arr(board.prizes)
      .map((p) => ({ position: num(o(p).position) ?? 0, amount: num(o(p).amount) ?? 0 }))
      .filter((p) => p.position > 0)
      .sort((a, b) => a.position - b.position),
    cpm: model === 'CPM' ? { payRate: num(cpm.payRate, cpm.rate) ?? 0, minViews: num(cpm.minViews), maxViewsPerPost: num(cpm.maxViewsPerPost) } : null,
    budget: Object.keys(budget).length ? { value: num(budget.value) ?? 0, spent: num(budget.spent) ?? 0, remaining: num(budget.remaining) ?? 0 } : null,
    participantCount: num(c.participantCount),
    activePosterCount: num(c.activePosterCount),
    platforms: arr(o(c.targeting).platforms).filter((p): p is string => typeof p === 'string'),
    hashtags: arr(o(req.text).hashtags).filter((h): h is string => typeof h === 'string'),
    mentions: [...new Set(mentions)],
    periodId: text(period.id),
    periodEnd: date(period.endDate),
    joined: joinedIds.has(id) || c.isJoined === true || c.joined === true,
  };
}

// --- Leaderboards -----------------------------------------------------------

export function rankRow(raw: unknown): ViewxRankRow | null {
  const r = o(raw);
  const user = o(r.user);
  const username = text(r.username, user.username);
  const position = num(r.position, r.rank);
  if (!username && !text(r.userId)) return null;
  return {
    position: position ?? 0,
    userId: text(r.userId, user.id),
    username: username ?? String(r.userId),
    avatar: text(r.profilePicture, r.image, r.avatar, user.profilePicture, user.image),
    totalViews: num(r.totalViews, r.views) ?? 0,
    viewsGained: num(r.viewsGained),
    posts: num(r.submissionCount, r.posts, r.postCount),
    positionChange: num(r.positionChange),
    projectedPrize: num(r.projectedPrize, r.totalPrize, r.amount),
  };
}

export function board(campaignId: string, periodId: string, rankingsAnswer: unknown, me: { userId?: string | null; username?: string | null; rank?: unknown }): ViewxBoard {
  const rows = listOf(rankingsAnswer, 'rankings').map(rankRow).filter((r): r is ViewxRankRow => r !== null);
  const sameUser = (r: ViewxRankRow) =>
    (me.userId && r.userId === me.userId) || (me.username && r.username.toLowerCase() === me.username.toLowerCase());
  let mine = rows.find(sameUser) ?? null;
  // leaderboard.getUserRank answers the owner's row when they are below the page we read.
  if (!mine && me.rank !== undefined) {
    const r = o(me.rank);
    const row = rankRow({ ...o(r.ranking), ...r, username: text(r.username, o(r.user).username, me.username) });
    if (row && (row.position > 0 || row.totalViews > 0)) mine = row;
  }
  return { campaignId, periodId, rows, me: mine };
}

// --- The account ------------------------------------------------------------

export function viewsByDay(raw: unknown): ViewxDay[] {
  const platforms = ['instagram', 'tiktok', 'youtube', 'kwai', 'facebook', 'xcom'];
  return listOf(raw, 'days')
    .map((d) => {
      const x = o(d);
      const day = text(x.date, x.day);
      if (!day) return null;
      const byPlatform: Record<string, number> = {};
      for (const p of platforms) {
        const v = num(x[p], o(x.byPlatform)[p], o(x.platforms)[p]);
        if (v) byPlatform[p] = v;
      }
      return { date: day.slice(0, 10), views: num(x.views, x.totalViews) ?? 0, posts: num(x.posts, x.submissions) ?? 0, byPlatform };
    })
    .filter((d): d is ViewxDay => d !== null);
}

export function earning(raw: unknown): ViewxEarning | null {
  const e = o(raw);
  const id = text(e.id);
  if (!id) return null;
  const c = e.campaign;
  return {
    id,
    amount: num(e.amount, e.value) ?? 0,
    status: text(e.status) ?? 'unknown',
    campaign: isObj(c) ? text(c.name, c.slug) : text(c, e.campaignName),
    createdAt: date(e.createdAt, e.date),
    paidAt: date(e.paidAt),
  };
}

export function withdrawal(raw: unknown): ViewxWithdrawal | null {
  const w = o(raw);
  const id = text(w.id, w.code);
  if (!id) return null;
  return { id, amount: num(w.amount) ?? 0, status: text(w.status) ?? 'unknown', createdAt: date(w.createdAt), paidAt: date(w.paidAt) };
}

export function submission(raw: unknown, campaignId: string | null): ViewxSubmission | null {
  const s = o(raw);
  const id = text(s.id, s._id);
  if (!id) return null;
  return {
    id,
    campaignId: text(s.campaignId) ?? campaignId,
    platform: text(s.platform, o(s.account).platform),
    url: text(s.url, s.postUrl, s.link),
    status: text(s.status),
    views: num(s.views, s.viewCount, s.totalViews, o(s.metrics).views) ?? 0,
    createdAt: date(s.createdAt, s.postedAt, s.publishedAt),
  };
}

export interface AccountAnswers {
  user: unknown;
  balance: unknown;
  withdrawalOverview: unknown;
  earnings: unknown;
  withdrawals: unknown;
  viewsByDay: unknown;
  positions: unknown;
  submissions: Array<{ campaignId: string; answer: unknown }>;
  connected: unknown;
}

export function account(a: AccountAnswers): ViewxAccount | null {
  const u = o(o(a.user).user ?? a.user);
  const id = text(u.id);
  if (!id) return null;
  const bal = o(a.balance);
  const over = o(a.withdrawalOverview);
  const name = [text(u.firstName), text(u.lastName)].filter(Boolean).join(' ').trim();
  return {
    user: { id, username: text(u.username) ?? id, name: name || text(u.name) },
    balance: {
      available: num(bal.available, over.available, bal.approved) ?? 0,
      incoming: num(bal.incoming, bal.pending) ?? 0,
      paid: num(bal.paid, bal.withdrawn) ?? 0,
      minimumWithdrawal: num(over.minimum),
    },
    earnings: listOf(a.earnings, 'earnings').map(earning).filter((e): e is ViewxEarning => e !== null),
    withdrawals: listOf(a.withdrawals).map(withdrawal).filter((w): w is ViewxWithdrawal => w !== null),
    viewsByDay: viewsByDay(a.viewsByDay),
    positions: listOf(a.positions, 'positions').map((p) => ({
      campaignId: text(o(p).campaignId) ?? '',
      position: num(o(p).position),
      amount: num(o(p).amount),
    })).filter((p) => p.campaignId),
    submissions: a.submissions.flatMap(({ campaignId, answer }) =>
      listOf(answer, 'submissions').map((s) => submission(s, campaignId)).filter((s): s is ViewxSubmission => s !== null),
    ),
    connectedAccounts: listOf(a.connected, 'accounts').map((c) => ({
      platform: text(o(c).platform) ?? 'unknown',
      handle: text(o(c).username, o(c).handle, o(c).name) ?? '',
      status: text(o(c).status),
    })),
  };
}
