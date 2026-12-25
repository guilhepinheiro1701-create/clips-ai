/**
 * Forecasts for the Ranking screen and the MCP: daily views ahead, where the
 * owner finishes on each campaign's leaderboard, and what that is worth.
 *
 * Pure maths, client-safe, the same numbers on the phone, the website and in
 * Claude's tools. Every forecast comes in three scenarios so the screen shows
 * a range, never one confident number:
 * - views ahead: Holt's linear smoothing (damped trend) on daily views, with a
 *   band of about ±1.28σ of the one-step error, widening with √h (≈ 80 %);
 * - leaderboards: each clipper's daily pace from the snapshot history (or
 *   Viewx's own "viewsGained"), carried to the campaign's end; the owner's
 *   pace is scaled by the same low/high spread as the views forecast;
 * - money: the prize table at the projected position (LEADERBOARD) or
 *   views ÷ 1000 × payRate (CPM), counted on the day the campaign ends.
 */
import type { ViewxBoard, ViewxCampaign, ViewxData, ViewxDay, ViewxPoint, ViewxRankRow } from './types';

const DAY = 86_400_000;

export type Scenario = 'low' | 'base' | 'high';
export const SCENARIOS: Scenario[] = ['low', 'base', 'high'];

export interface ForecastDay {
  date: string;
  /** Observed daily views, null in the future. */
  views: number | null;
  low: number | null;
  base: number | null;
  high: number | null;
}

export interface CampaignOutlook {
  campaignId: string;
  slug: string;
  name: string;
  model: string;
  endDate: string;
  daysLeft: number;
  /** Counted in the chosen window: the campaign ends before the window does. */
  endsInWindow: boolean;
  views: number;
  position: number | null;
  /** The owner's views per day on this campaign, as measured. */
  pace: number;
  paceSource: 'history' | 'viewsGained' | 'share' | 'none';
  projected: Record<Scenario, { views: number; position: number | null; prize: number }>;
  /** Views still missing to reach the next paid position, or to pass the one above. */
  nextGoal: { position: number; views: number; perDay: number; prize: number } | null;
  prizeNow: number;
}

export interface EarningsPoint {
  date: string;
  /** Cumulative BRL earned so far (observed), null in the future. */
  earned: number | null;
  low: number | null;
  base: number | null;
  high: number | null;
}

export interface ViewxForecast {
  horizonDays: number;
  from: string;
  to: string;
  views: ForecastDay[];
  viewsTotal: Record<Scenario, number>;
  campaigns: CampaignOutlook[];
  earnings: EarningsPoint[];
  /** BRL expected inside the window, per scenario. */
  revenue: Record<Scenario, number>;
  cost: number;
  profit: Record<Scenario, number>;
  /** BRL per day over the last 30 days of earnings, for reference. */
  recentPerDay: number;
  notes: string[];
}

// --- Small helpers ----------------------------------------------------------

export const dayOf = (iso: string | Date) => (typeof iso === 'string' ? iso.slice(0, 10) : iso.toISOString().slice(0, 10));
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);
const round = (n: number) => Math.round(n);
const money = (n: number) => Math.round(n * 100) / 100;

/** Daily views with every missing day filled with zero, oldest first. */
export function fillDays(days: ViewxDay[], until?: string): ViewxDay[] {
  const sorted = [...days].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date)).sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) return [];
  const byDate = new Map(sorted.map((d) => [d.date, d]));
  const out: ViewxDay[] = [];
  const last = until && until > sorted[sorted.length - 1]!.date ? until : sorted[sorted.length - 1]!.date;
  for (let d = sorted[0]!.date; d <= last; d = addDays(d, 1)) {
    out.push(byDate.get(d) ?? { date: d, views: 0, posts: 0, byPlatform: {} });
  }
  return out;
}

/**
 * Holt's linear method with a damped trend. Returns the level, the trend and
 * the standard deviation of the one-step-ahead errors.
 */
export function holt(series: number[], alpha = 0.35, beta = 0.15) {
  if (series.length === 0) return { level: 0, trend: 0, sigma: 0 };
  if (series.length === 1) return { level: series[0]!, trend: 0, sigma: series[0]! * 0.5 };
  let level = series[0]!;
  let trend = series[1]! - series[0]!;
  const errors: number[] = [];
  for (let i = 1; i < series.length; i++) {
    const guess = level + trend;
    errors.push(series[i]! - guess);
    const prev = level;
    level = alpha * series[i]! + (1 - alpha) * guess;
    trend = beta * (level - prev) + (1 - beta) * trend;
  }
  const mean = errors.reduce((s, e) => s + e, 0) / errors.length;
  const sigma = Math.sqrt(errors.reduce((s, e) => s + (e - mean) ** 2, 0) / Math.max(1, errors.length - 1));
  return { level, trend, sigma };
}

const PHI = 0.9; // trend damping per day
const Z80 = 1.2816;

/** Daily views ahead, `horizon` days after `last`, never negative. */
export function forecastDaily(history: number[], horizon: number) {
  const { level, trend, sigma } = holt(history);
  const out: Array<Record<Scenario, number>> = [];
  let damp = 0;
  for (let h = 1; h <= horizon; h++) {
    damp += PHI ** h;
    const base = Math.max(0, level + damp * trend);
    const spread = Z80 * sigma * Math.sqrt(h);
    out.push({ low: Math.max(0, base - spread), base, high: base + spread });
  }
  return out;
}

const MAX_SPREAD = 5;
/** low/high as a fraction of base over the window, for scaling paces. */
function spreadOf(daily: Array<Record<Scenario, number>>): { low: number; high: number } {
  const sum = (k: Scenario) => daily.reduce((s, d) => s + d[k], 0);
  const base = sum('base');
  if (base <= 0) return { low: 0.6, high: 1.5 };
  // Next to a base of almost nothing any spread is thousands of times it.
  return { low: Math.min(1, sum('low') / base), high: Math.min(MAX_SPREAD, Math.max(1, sum('high') / base)) };
}

// --- Paces ------------------------------------------------------------------

const keyOf = (r: Pick<ViewxRankRow, 'userId' | 'username'>) => r.userId ?? r.username.toLowerCase();

/**
 * Views per day from a series of (time, total) readings: the slope between the
 * oldest and newest reading of the last `windowDays`.
 */
export function paceFrom(readings: Array<{ at: number; views: number }>, windowDays = 7): number | null {
  if (readings.length < 2) return null;
  const sorted = [...readings].sort((a, b) => a.at - b.at);
  const newest = sorted[sorted.length - 1]!;
  const oldest = sorted.find((r) => newest.at - r.at <= windowDays * DAY) ?? sorted[0]!;
  const days = (newest.at - oldest.at) / DAY;
  if (days < 0.5) return null;
  return Math.max(0, (newest.views - oldest.views) / days);
}

function rowPace(campaignId: string, row: ViewxRankRow, history: ViewxPoint[], now: ViewxData): number {
  const k = keyOf(row);
  const readings = history
    .map((p) => ({ at: Date.parse(p.takenAt), views: p.views[campaignId]?.[k] }))
    .filter((r): r is { at: number; views: number } => typeof r.views === 'number');
  readings.push({ at: Date.parse(now.takenAt), views: row.totalViews });
  return paceFrom(readings) ?? row.viewsGained ?? 0;
}

// --- Leaderboards -----------------------------------------------------------

export function prizeAt(c: Pick<ViewxCampaign, 'prizes'>, position: number | null): number {
  if (!position) return 0;
  return c.prizes.find((p) => p.position === position)?.amount ?? 0;
}

/** Final position if the owner ends with `views` and everyone else with theirs. */
export function positionFor(views: number, others: number[]): number {
  return 1 + others.filter((v) => v > views).length;
}

function daysLeftOf(c: ViewxCampaign, now: number) {
  return Math.max(0, (Date.parse(c.periodEnd ?? c.endDate) - now) / DAY);
}

export function campaignOutlook(
  c: ViewxCampaign,
  board: ViewxBoard | undefined,
  data: ViewxData,
  history: ViewxPoint[],
  spread: { low: number; high: number },
  windowEnd: number,
  shareOfDaily: number,
): CampaignOutlook {
  const now = Date.parse(data.takenAt);
  const left = daysLeftOf(c, now);
  const me = board?.me ?? null;
  const position = data.account?.positions.find((p) => p.campaignId === c.id)?.position ?? me?.position ?? null;
  const views = me?.totalViews ?? 0;

  // The owner's pace: measured across snapshots, else Viewx's daily gain,
  // else this campaign's share of the account's daily views.
  let pace = 0;
  let paceSource: CampaignOutlook['paceSource'] = 'none';
  const mine = history
    .map((p) => ({ at: Date.parse(p.takenAt), views: p.mine[c.id] }))
    .filter((r): r is { at: number; views: number } => typeof r.views === 'number');
  if (me) mine.push({ at: now, views: me.totalViews });
  const measured = paceFrom(mine);
  if (measured !== null) {
    pace = measured;
    paceSource = 'history';
  } else if (me?.viewsGained != null) {
    pace = me.viewsGained;
    paceSource = 'viewsGained';
  } else if (shareOfDaily > 0) {
    pace = shareOfDaily;
    paceSource = 'share';
  }

  const others = (board?.rows ?? [])
    .filter((r) => !me || keyOf(r) !== keyOf(me))
    .map((r) => ({ row: r, final: r.totalViews + rowPace(c.id, r, history, data) * left }));
  const finals = others.map((o) => o.final);

  const projected = {} as CampaignOutlook['projected'];
  for (const s of SCENARIOS) {
    const factor = s === 'base' ? 1 : spread[s];
    const end = views + pace * factor * left;
    const pos = board && board.rows.length > 0 ? positionFor(end, finals) : position;
    projected[s] = {
      views: round(end),
      position: pos,
      prize: c.model === 'CPM' && c.cpm ? money((pace * factor * left) / 1000 * c.cpm.payRate) : prizeAt(c, pos),
    };
  }

  // The next paid position worth chasing: the best one the base case does not reach.
  let nextGoal: CampaignOutlook['nextGoal'] = null;
  if (c.model === 'LEADERBOARD' && c.prizes.length > 0 && left > 0) {
    const basePos = projected.base.position ?? Number.POSITIVE_INFINITY;
    const target = [...c.prizes].sort((a, b) => b.position - a.position).find((p) => p.position < basePos);
    if (target) {
      // To finish at position p, beat the p-th best final among the others.
      const sorted = [...finals].sort((a, b) => b - a);
      const toBeat = sorted[target.position - 1] ?? 0;
      const need = Math.max(0, toBeat - views + 1);
      nextGoal = { position: target.position, views: round(need), perDay: round(need / Math.max(left, 1)), prize: target.amount };
    }
  }

  return {
    campaignId: c.id,
    slug: c.slug,
    name: c.name,
    model: c.model,
    endDate: c.periodEnd ?? c.endDate,
    daysLeft: Math.ceil(left),
    endsInWindow: Date.parse(c.periodEnd ?? c.endDate) <= windowEnd,
    views,
    position,
    pace: round(pace),
    paceSource,
    projected,
    nextGoal,
    prizeNow: c.model === 'LEADERBOARD' ? prizeAt(c, position) : 0,
  };
}

// --- Everything -------------------------------------------------------------

export function forecast(data: ViewxData, history: ViewxPoint[], options: { horizonDays?: number; monthlyCost?: number } = {}): ViewxForecast {
  const horizon = Math.min(365, Math.max(1, Math.round(options.horizonDays ?? 30)));
  const cost = money(Math.max(0, options.monthlyCost ?? 0) * (horizon / 30));
  const today = dayOf(data.takenAt);
  const to = addDays(today, horizon);
  const windowEnd = Date.parse(`${to}T23:59:59-03:00`);
  const notes: string[] = [];

  // Daily views: the last 90 days observed, then the forecast. Today is still
  // being counted, so the model learns from the days before it.
  const days = fillDays(data.account?.viewsByDay ?? [], today);
  const complete = days.filter((d) => d.date < today).slice(-60);
  const daily = forecastDaily(complete.map((d) => d.views), horizon + 1);
  const views: ForecastDay[] = days.slice(-90).map((d) => ({ date: d.date, views: d.views, low: null, base: null, high: null }));
  const lastSeen = views[views.length - 1];
  if (lastSeen) Object.assign(lastSeen, { low: lastSeen.views, base: lastSeen.views, high: lastSeen.views });
  for (let h = 1; h <= horizon; h++) {
    const f = daily[h]!;
    views.push({ date: addDays(today, h), views: null, low: round(f.low), base: round(f.base), high: round(f.high) });
  }
  const viewsTotal = { low: 0, base: 0, high: 0 } as Record<Scenario, number>;
  for (const s of SCENARIOS) viewsTotal[s] = round(daily.slice(1).reduce((sum, d) => sum + d[s], 0));
  if (complete.length < 7) notes.push('Menos de 7 dias de views na conta: a previsão de views ainda é grosseira.');

  // Campaign outlooks: joined campaigns, or every campaign with the owner on the board.
  const spread = spreadOf(daily.slice(1));
  const relevant = data.campaigns.filter((c) => c.joined || data.boards[c.id]?.me);
  const dailyBase = daily[1]?.base ?? 0;
  const campaigns = relevant
    .filter((c) => c.status === 'active' || Date.parse(c.endDate) > Date.parse(data.takenAt))
    .map((c) => campaignOutlook(c, data.boards[c.id], data, history, spread, windowEnd, relevant.length ? dailyBase / relevant.length : 0))
    .sort((a, b) => a.daysLeft - b.daysLeft);
  if (!data.account) notes.push('Sem sessão da Viewx: só dados públicos. Conecte a conta para ver suas posições e ganhos.');
  if (history.length < 2) notes.push('Poucas leituras ainda: o ritmo de cada clipador usa o ganho diário da Viewx até haver histórico.');

  // Money: what is already earned, then each campaign's prize on its last day.
  const earned = (data.account?.earnings ?? []).filter((e) => e.status !== 'cancelled' && e.createdAt);
  const byDay = new Map<string, number>();
  for (const e of earned) byDay.set(dayOf(e.createdAt!), (byDay.get(dayOf(e.createdAt!)) ?? 0) + e.amount);
  const first = [...byDay.keys()].sort()[0] ?? addDays(today, -30);
  const start = first < addDays(today, -90) ? addDays(today, -90) : first;
  // Earnings older than the chart start the line instead of being dropped.
  let cumulative = [...byDay.entries()].filter(([d]) => d < start).reduce((s, [, a]) => s + a, 0);
  const earnings: EarningsPoint[] = [];
  for (let d = start; d <= today; d = addDays(d, 1)) {
    cumulative += byDay.get(d) ?? 0;
    earnings.push({ date: d, earned: money(cumulative), low: null, base: null, high: null });
  }
  const now = earnings[earnings.length - 1]?.earned ?? 0;
  if (earnings.length) Object.assign(earnings[earnings.length - 1]!, { low: now, base: now, high: now });

  const revenue = { low: 0, base: 0, high: 0 } as Record<Scenario, number>;
  const running = { low: now, base: now, high: now } as Record<Scenario, number>;
  const payday = new Map<string, Record<Scenario, number>>();
  for (const o of campaigns.filter((x) => x.endsInWindow)) {
    const d = dayOf(o.endDate) < today ? today : dayOf(o.endDate);
    const add = payday.get(d) ?? { low: 0, base: 0, high: 0 };
    for (const s of SCENARIOS) add[s] += o.projected[s].prize;
    payday.set(d, add);
  }
  for (let h = 1; h <= horizon; h++) {
    const d = addDays(today, h);
    const add = payday.get(d) ?? (h === 1 ? payday.get(today) : undefined);
    if (add) for (const s of SCENARIOS) running[s] += add[s];
    earnings.push({ date: d, earned: null, low: money(running.low), base: money(running.base), high: money(running.high) });
  }
  for (const s of SCENARIOS) revenue[s] = money(running[s] - now);
  const profit = { low: money(revenue.low - cost), base: money(revenue.base - cost), high: money(revenue.high - cost) };

  const monthAgo = addDays(today, -30);
  const recentPerDay = money(earned.filter((e) => dayOf(e.createdAt!) > monthAgo).reduce((s, e) => s + e.amount, 0) / 30);
  if (campaigns.length > 0 && campaigns.every((c) => !c.endsInWindow)) {
    notes.push('Nenhuma campanha termina neste período: a previsão só conta prêmios pagos no fim da campanha. Aumente o período.');
  }

  return { horizonDays: horizon, from: today, to, views, viewsTotal, campaigns, earnings, revenue, cost, profit, recentPerDay, notes };
}

/** The thin history point kept from a full snapshot. */
export function pointOf(data: ViewxData): ViewxPoint {
  const views: ViewxPoint['views'] = {};
  const mine: ViewxPoint['mine'] = {};
  for (const [id, board] of Object.entries(data.boards)) {
    views[id] = Object.fromEntries(board.rows.map((r) => [keyOf(r), r.totalViews]));
    if (board.me) mine[id] = board.me.totalViews;
  }
  return { takenAt: data.takenAt, views, mine };
}

export { daysBetween };
