/**
 * People, money and where to put the views, on top of the gains and the forecast:
 * - clippers: everyone on the leaderboards added up over all campaigns, with the ones the owner follows;
 * - clipper: one person against the owner, campaign by campaign, with both curves over the readings kept;
 * - moneyOf: earnings by campaign and by month, and the money moving now;
 * - bestSplit: how to divide the owner's daily views over the campaigns to earn the most.
 *
 * Pure maths, client-safe (src/viewx/service.ts serves it; the MCP tools viewx_clipper and viewx_best_split too).
 */
import { prizeAt } from './forecast';
import { runCampaign, type Gains } from './insights';
import type { ViewxCampaign, ViewxData, ViewxPoint } from './types';

const money = (n: number) => Math.round(n * 100) / 100;
const same = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());
const plain = (name: string) => name.trim().replace(/^@/, '').toLowerCase();

export interface ClipperPlace {
  campaignId: string;
  position: number;
  totalViews: number;
  gained: number;
  perDay: number;
  /** BRL at this position now. */
  prize: number;
}

export interface Clipper {
  userId: string | null;
  username: string;
  avatar: string | null;
  mine: boolean;
  followed: boolean;
  totalViews: number;
  gained: number;
  perDay: number;
  /** BRL if every campaign ended now. */
  prizes: number;
  places: ClipperPlace[];
}

/** Everyone on the boards, most views gained first. `limit` never drops the owner or someone followed. */
export function clippers(data: ViewxData, gains: Gains, followed: string[] = [], limit = 50): Clipper[] {
  const all = new Map<string, Clipper>();
  for (const g of gains.campaigns) {
    const c = data.campaigns.find((x) => x.id === g.campaignId);
    for (const r of g.rows) {
      const key = r.userId ?? plain(r.username);
      const at = all.get(key) ?? { userId: r.userId, username: r.username, avatar: r.avatar, mine: r.mine, followed: followed.includes(plain(r.username)), totalViews: 0, gained: 0, perDay: 0, prizes: 0, places: [] };
      const prize = c ? prizeAt(c, r.position) : 0;
      at.avatar ??= r.avatar;
      at.mine ||= r.mine;
      at.totalViews += r.totalViews;
      at.gained += r.gained;
      at.perDay += r.perDay;
      at.prizes = money(at.prizes + prize);
      at.places.push({ campaignId: g.campaignId, position: r.position, totalViews: r.totalViews, gained: r.gained, perDay: r.perDay, prize });
      all.set(key, at);
    }
  }
  const list = [...all.values()].sort((a, b) => b.gained - a.gained || b.totalViews - a.totalViews);
  return list.filter((c, i) => i < limit || c.mine || c.followed);
}

export interface ClipperCompare {
  clipper: Clipper;
  me: Clipper | null;
  /** Views on the boards at each reading, both people, oldest first. Null when that reading lacks them. */
  curve: Array<{ at: string; them: number | null; me: number | null }>;
  /** Per campaign both are in: views between the two, and days until the owner passes at today's pace. */
  shared: Array<{ campaignId: string; gap: number; daysToPass: number | null }>;
}

export function clipper(data: ViewxData, history: ViewxPoint[], gains: Gains, username: string, followed: string[] = []): ClipperCompare | null {
  const all = clippers(data, gains, followed, Infinity);
  const them = all.find((c) => same(plain(username), c.username) || c.userId === username);
  if (!them) return null;
  const me = all.find((c) => c.mine) ?? null;
  // Only the campaigns they are in now, so a finished one does not make the line fall.
  const sum = (p: ViewxPoint, who: Clipper) => {
    let seen = false;
    let views = 0;
    for (const at of who.places) {
      const v = p.views[at.campaignId]?.[who.userId ?? plain(who.username)] ?? (who.mine ? p.mine[at.campaignId] : undefined);
      if (typeof v === 'number') { views += v; seen = true; }
    }
    return seen ? views : null;
  };
  // One reading a day is enough for a curve.
  const daily = new Map<string, ViewxPoint>();
  for (const p of history) daily.set(p.takenAt.slice(0, 10), p);
  daily.delete(data.takenAt.slice(0, 10));
  const curve = [...daily.values()].sort((a, b) => a.takenAt.localeCompare(b.takenAt)).map((p) => ({ at: p.takenAt, them: sum(p, them), me: me && sum(p, me) }));
  curve.push({ at: data.takenAt, them: them.totalViews, me: me?.totalViews ?? null });
  const shared = them.mine || !me ? [] : them.places.flatMap((t) => {
    const m = me.places.find((x) => x.campaignId === t.campaignId);
    if (!m) return [];
    const gap = t.totalViews - m.totalViews;
    const closing = m.perDay - t.perDay;
    return [{ campaignId: t.campaignId, gap, daysToPass: gap > 0 && closing > 0 ? Math.ceil(gap / closing) : null }];
  });
  return { clipper: them, me, curve, shared };
}

export interface MoneyFlow {
  /** BRL per campaign, most first; cancelled earnings are left out. */
  byCampaign: Array<{ name: string; image: string | null; amount: number; count: number }>;
  /** The last six calendar months, oldest first. */
  byMonth: Array<{ month: string; amount: number }>;
  total: number;
}

export function moneyOf(data: ViewxData): MoneyFlow {
  const earnings = (data.account?.earnings ?? []).filter((e) => e.status !== 'cancelled');
  const by = new Map<string, MoneyFlow['byCampaign'][number]>();
  const months = new Map<string, number>();
  const now = new Date(data.takenAt);
  for (let i = 5; i >= 0; i--) months.set(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7), 0);
  for (const e of earnings) {
    const name = e.campaign ?? 'Outros';
    const at = by.get(name) ?? { name, image: data.campaigns.find((c) => c.name === name || c.slug === name)?.image ?? null, amount: 0, count: 0 };
    at.amount = money(at.amount + e.amount);
    at.count += 1;
    by.set(name, at);
    const month = e.createdAt?.slice(0, 7);
    if (month && months.has(month)) months.set(month, money(months.get(month)! + e.amount));
  }
  return {
    byCampaign: [...by.values()].sort((a, b) => b.amount - a.amount),
    byMonth: [...months].map(([month, amount]) => ({ month, amount })),
    total: money(earnings.reduce((s, e) => s + e.amount, 0)),
  };
}

export interface Split {
  viewsPerDay: number;
  /** BRL when every campaign here ends, with this split. */
  earnings: number;
  /** BRL with the same views spread evenly over the campaigns the owner is in. */
  even: number;
  parts: Array<{ campaignId: string; name: string; joined: boolean; daysLeft: number; viewsPerDay: number; share: number; position: number | null; prize: number }>;
}

/** Views a day are dealt in twentieths: fine enough to act on, coarse enough to try every way. */
const STEPS = 20;

/**
 * The division of a day's views that pays the most. Prizes jump from place to place, so this tries every
 * way of dealing the twentieths (a knapsack over the campaigns) instead of following the next best view.
 */
export function bestSplit(data: ViewxData, history: ViewxPoint[], viewsPerDay: number, campaignIds?: string[]): Split {
  const now = Date.parse(data.takenAt);
  const running = (c: ViewxCampaign) => Date.parse(c.periodEnd ?? c.endDate) > now && c.status !== 'ended' && c.status !== 'completed';
  const live = data.campaigns.filter((c) => running(c) && (c.model === 'CPM' ? c.cpm : data.boards[c.id]?.rows.length));
  const chosen = campaignIds?.length ? live.filter((c) => campaignIds.includes(c.id) || campaignIds.includes(c.slug)) : live;
  const perDay = Math.max(0, viewsPerDay);
  const chunk = perDay / STEPS;
  const runs = chosen.map((c) => Array.from({ length: STEPS + 1 }, (_, k) => runCampaign(c, data, history, k * chunk)));

  let best = new Array<number>(STEPS + 1).fill(0);
  const picks: number[][] = [];
  for (const run of runs) {
    const next = new Array<number>(STEPS + 1).fill(0);
    const pick = new Array<number>(STEPS + 1).fill(0);
    for (let total = 0; total <= STEPS; total++) {
      for (let k = 0; k <= total; k++) {
        const worth = best[total - k]! + run[k]!.prize;
        // Strictly better only: the same money for fewer views leaves them for the others.
        if (k === 0 || worth > next[total]! + 0.005) { next[total] = worth; pick[total] = k; }
      }
    }
    best = next;
    picks.push(pick);
  }
  let left = STEPS;
  const parts: Split['parts'] = [];
  for (let i = chosen.length - 1; i >= 0; i--) {
    const k = picks[i]![left]!;
    left -= k;
    const r = runs[i]![k]!;
    const c = chosen[i]!;
    if (k > 0 || r.prize > 0) parts.push({ campaignId: c.id, name: c.name, joined: c.joined, daysLeft: r.daysLeft, viewsPerDay: Math.round(k * chunk), share: k / STEPS, position: r.position, prize: r.prize });
  }
  const joined = chosen.filter((c) => c.joined);
  const even = joined.reduce((s, c) => s + runCampaign(c, data, history, perDay / joined.length).prize, 0);
  return { viewsPerDay: Math.round(perDay), earnings: money(parts.reduce((s, p) => s + p.prize, 0)), even: money(even), parts: parts.sort((a, b) => b.prize - a.prize || b.share - a.share) };
}
