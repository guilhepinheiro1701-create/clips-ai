/**
 * The Viewx tab's working tools, on top of the snapshot and the forecast:
 * - gains: views each clipper (and the owner) gained over a chosen number of
 *   days, per campaign, plus the account's own numbers for that stretch;
 * - advice: for every campaign still running, what the owner can expect from
 *   it and whether to join, stay, leave or skip it;
 * - simulate: "if I bring N views a day for D days", where each campaign ends
 *   and what it pays, with the views a day each paid position needs;
 * - goals: monthly earnings, daily views and target positions, with progress
 *   and the pace still needed.
 *
 * Pure maths, client-safe: the phone, the website and Claude's tools get the
 * same numbers (src/viewx/service.ts serves them; MCP viewx_* tools too).
 */
import { dayOf, fillDays, paceFrom, positionFor, prizeAt, type ViewxForecast } from './forecast';
// Owner-facing text is Portuguese (the phone app is); numbers in Brazilian style.
const n0 = (n: number) => Math.round(n).toLocaleString('pt-BR');
const r2 = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
import type { ViewxBoard, ViewxCampaign, ViewxData, ViewxPoint, ViewxRankRow } from './types';

const DAY = 86_400_000;
const round = (n: number) => Math.round(n);
const money = (n: number) => Math.round(n * 100) / 100;
const keyOf = (r: Pick<ViewxRankRow, 'userId' | 'username'>) => r.userId ?? r.username.toLowerCase();

const running = (c: ViewxCampaign, now: number) => Date.parse(c.periodEnd ?? c.endDate) > now && c.status !== 'ended' && c.status !== 'completed';
const daysLeftOf = (c: ViewxCampaign, now: number) => Math.max(0, (Date.parse(c.periodEnd ?? c.endDate) - now) / DAY);

// --- The owner's own numbers ---------------------------------------------------

export interface MyStats {
  viewsPerDay7: number;
  viewsPerDay30: number;
  postsPerDay30: number;
  /** Average views a post brings, over the last 30 days. */
  viewsPerPost30: number;
  byPlatform30: Record<string, number>;
}

export function myStats(data: ViewxData): MyStats {
  const today = dayOf(data.takenAt);
  const days = fillDays(data.account?.viewsByDay ?? [], today).filter((d) => d.date < today);
  const last = (n: number) => days.slice(-n);
  const sum = (list: typeof days, f: (d: (typeof days)[number]) => number) => list.reduce((s, d) => s + f(d), 0);
  const d7 = last(7);
  const d30 = last(30);
  const views30 = sum(d30, (d) => d.views);
  const posts30 = sum(d30, (d) => d.posts);
  const byPlatform30: Record<string, number> = {};
  for (const d of d30) for (const [p, v] of Object.entries(d.byPlatform ?? {})) byPlatform30[p] = (byPlatform30[p] ?? 0) + v;
  return {
    viewsPerDay7: round(d7.length ? sum(d7, (d) => d.views) / d7.length : 0),
    viewsPerDay30: round(d30.length ? views30 / d30.length : 0),
    postsPerDay30: d30.length ? Math.round((posts30 / d30.length) * 10) / 10 : 0,
    viewsPerPost30: posts30 > 0 ? round(views30 / posts30) : 0,
    byPlatform30,
  };
}

// --- Gains over a window ----------------------------------------------------------

export interface GainRow {
  position: number;
  userId: string | null;
  username: string;
  avatar: string | null;
  totalViews: number;
  gained: number;
  perDay: number;
  mine: boolean;
}

export interface CampaignGains {
  campaignId: string;
  /** When the reading compared against was taken; null when Viewx's own daily gain was used. */
  since: string | null;
  /** Days actually covered (the history may be shorter than asked). */
  days: number;
  rows: GainRow[];
  me: GainRow | null;
}

export interface Gains {
  days: number;
  account: { views: number; posts: number; perDay: number; byPlatform: Record<string, number> };
  campaigns: CampaignGains[];
}

/** The newest reading at or before `at`, else the oldest one there is. */
function readingAt(history: ViewxPoint[], at: number): ViewxPoint | null {
  let best: ViewxPoint | null = null;
  for (const p of history) {
    const t = Date.parse(p.takenAt);
    if (t <= at && (!best || t > Date.parse(best.takenAt))) best = p;
  }
  if (best) return best;
  return [...history].sort((a, b) => Date.parse(a.takenAt) - Date.parse(b.takenAt))[0] ?? null;
}

export function gains(data: ViewxData, history: ViewxPoint[], days: number): Gains {
  const span = Math.min(365, Math.max(1, Math.round(days)));
  const now = Date.parse(data.takenAt);
  const today = dayOf(data.takenAt);
  const window = fillDays(data.account?.viewsByDay ?? [], today).filter((d) => d.date < today).slice(-span);
  const byPlatform: Record<string, number> = {};
  for (const d of window) for (const [p, v] of Object.entries(d.byPlatform ?? {})) byPlatform[p] = (byPlatform[p] ?? 0) + v;
  const views = window.reduce((s, d) => s + d.views, 0);
  const account = { views, posts: window.reduce((s, d) => s + d.posts, 0), perDay: round(window.length ? views / window.length : 0), byPlatform };

  const campaigns: CampaignGains[] = [];
  for (const c of data.campaigns) {
    const board = data.boards[c.id];
    if (!board || board.rows.length === 0) continue;
    const base = readingAt(history.filter((p) => p.views[c.id]), now - span * DAY);
    const covered = base ? Math.max(0, (now - Date.parse(base.takenAt)) / DAY) : 0;
    const useHistory = base !== null && covered >= 0.5;
    const meKey = board.me ? keyOf(board.me) : null;
    const rowsWithMe = [...board.rows];
    if (board.me && !rowsWithMe.some((r) => keyOf(r) === meKey)) rowsWithMe.push(board.me);
    const rows = rowsWithMe
      .map((r): GainRow => {
        const mine = keyOf(r) === meKey;
        // Someone who was not on the board then gained everything they have now, at most.
        const before = useHistory ? (base!.views[c.id]?.[keyOf(r)] ?? (mine ? base!.mine[c.id] : undefined) ?? 0) : 0;
        const gained = useHistory ? Math.max(0, r.totalViews - before) : Math.max(0, (r.viewsGained ?? 0) * span);
        const d = useHistory ? Math.max(covered, 0.5) : span;
        return { position: r.position, userId: r.userId, username: r.username, avatar: r.avatar ?? null, totalViews: r.totalViews, gained: round(gained), perDay: round(gained / d), mine };
      })
      .sort((a, b) => b.gained - a.gained);
    campaigns.push({
      campaignId: c.id,
      since: useHistory ? base!.takenAt : null,
      days: useHistory ? Math.round(covered * 10) / 10 : span,
      rows,
      me: rows.find((r) => r.mine) ?? null,
    });
  }
  return { days: span, account, campaigns };
}

// --- Where a pace ends -------------------------------------------------------------

/** Everyone else's views at the campaign's end, at their measured pace. */
function othersAtEnd(c: ViewxCampaign, board: ViewxBoard | undefined, history: ViewxPoint[], data: ViewxData): number[] {
  const now = Date.parse(data.takenAt);
  const left = daysLeftOf(c, now);
  const me = board?.me ? keyOf(board.me) : null;
  return (board?.rows ?? [])
    .filter((r) => keyOf(r) !== me)
    .map((r) => {
      const readings = history
        .map((p) => ({ at: Date.parse(p.takenAt), views: p.views[c.id]?.[keyOf(r)] }))
        .filter((x): x is { at: number; views: number } => typeof x.views === 'number');
      readings.push({ at: now, views: r.totalViews });
      const pace = paceFrom(readings) ?? r.viewsGained ?? 0;
      return r.totalViews + pace * left;
    })
    .sort((a, b) => b - a);
}

export interface Rung {
  position: number;
  prize: number;
  /** Views the owner needs on this campaign by its end to finish here. */
  views: number;
  perDay: number;
}

export interface CampaignRun {
  campaignId: string;
  name: string;
  model: string;
  daysLeft: number;
  /** Days of the simulation that fall inside the campaign. */
  daysCounted: number;
  viewsNow: number;
  viewsAtEnd: number;
  position: number | null;
  prize: number;
  /** Paid only when the campaign ends; true when that is inside the simulated days. */
  paidInWindow: boolean;
  ladder: Rung[];
}

/** What `pacePerDay` views a day on campaign `c` brings by its end. */
export function runCampaign(c: ViewxCampaign, data: ViewxData, history: ViewxPoint[], pacePerDay: number, windowDays?: number): CampaignRun {
  const now = Date.parse(data.takenAt);
  const left = daysLeftOf(c, now);
  const board = data.boards[c.id];
  const viewsNow = board?.me?.totalViews ?? 0;
  const counted = Math.min(left, windowDays ?? left);
  const end = viewsNow + Math.max(0, pacePerDay) * counted;
  const others = othersAtEnd(c, board, history, data);
  const hasBoard = Boolean(board && board.rows.length > 0);
  const position = hasBoard ? positionFor(end, others) : null;

  let prize = 0;
  if (c.model === 'CPM' && c.cpm) {
    let paid = (Math.max(0, pacePerDay) * counted) / 1000 * c.cpm.payRate;
    if (c.budget) paid = Math.min(paid, Math.max(0, c.budget.remaining));
    prize = money(paid);
  } else {
    prize = prizeAt(c, position);
  }

  const ladder: Rung[] = c.model === 'CPM' ? [] : [...c.prizes]
    .sort((a, b) => a.position - b.position)
    .map((p) => {
      const toBeat = others[p.position - 1] ?? 0;
      const need = Math.max(0, toBeat + 1 - viewsNow);
      return { position: p.position, prize: p.amount, views: round(need), perDay: round(need / Math.max(left, 0.5)) };
    });

  return {
    campaignId: c.id,
    name: c.name,
    model: c.model,
    daysLeft: Math.ceil(left),
    daysCounted: Math.round(counted * 10) / 10,
    viewsNow: round(viewsNow),
    viewsAtEnd: round(end),
    position,
    prize,
    paidInWindow: c.model === 'CPM' || windowDays === undefined || left <= windowDays,
    ladder,
  };
}

// --- Join, stay, leave ----------------------------------------------------------------

export type Verdict = 'join' | 'stay' | 'leave' | 'skip';

export interface Advice {
  campaignId: string;
  slug: string;
  name: string;
  model: string;
  joined: boolean;
  daysLeft: number;
  verdict: Verdict;
  /** BRL expected at the pace assumed. */
  expected: number;
  /** BRL per 1000 views the owner would bring there. */
  perThousand: number;
  /** Views a day assumed on this campaign. */
  pace: number;
  position: number | null;
  /** Views a day needed for the last paid place (LEADERBOARD). */
  lastPaid: Rung | null;
  participants: number | null;
  reasons: string[];
  /** Higher is better: what to work on first. */
  score: number;
}

export function advise(data: ViewxData, history: ViewxPoint[], forecast: ViewxForecast | null): Advice[] {
  const now = Date.parse(data.takenAt);
  const stats = myStats(data);
  const joined = data.campaigns.filter((c) => c.joined && running(c, now));
  // What the owner can bring to one more campaign: their daily views split over what they are in, plus it.
  const capacity = Math.max(stats.viewsPerDay7, stats.viewsPerDay30);
  const share = capacity / Math.max(1, joined.length + 1);

  const out: Advice[] = [];
  for (const c of data.campaigns) {
    if (!running(c, now)) continue;
    const left = daysLeftOf(c, now);
    const outlook = forecast?.campaigns.find((o) => o.campaignId === c.id);
    const pace = c.joined && outlook && outlook.pace > 0 ? outlook.pace : share;
    const run = runCampaign(c, data, history, pace);
    const brought = pace * left;
    const lastPaid = run.ladder.length ? run.ladder[run.ladder.length - 1]! : null;
    const reasons: string[] = [];
    let verdict: Verdict;

    if (c.model === 'CPM' && c.cpm) {
      const budgetLeft = c.budget ? c.budget.remaining : null;
      reasons.push(`Paga R$ ${r2(c.cpm.payRate)} a cada 1000 views${c.cpm.minViews ? `, a partir de ${n0(c.cpm.minViews)} views por post` : ''}.`);
      if (budgetLeft !== null) reasons.push(`Restam R$ ${n0(budgetLeft)} do orçamento.`);
      verdict = budgetLeft !== null && budgetLeft <= 0 ? (c.joined ? 'leave' : 'skip') : c.joined ? 'stay' : 'join';
      if (budgetLeft !== null && budgetLeft <= 0) reasons.push('O orçamento acabou: as views não pagam mais.');
    } else {
      if (run.position !== null) reasons.push(`Com ${n0(pace)} views por dia você termina perto do #${run.position}${run.prize > 0 ? `, R$ ${n0(run.prize)}` : ', fora dos prêmios'}.`);
      if (lastPaid) reasons.push(`O último lugar pago (#${lastPaid.position}) pede cerca de ${n0(lastPaid.perDay)} views por dia.`);
      const reachable = lastPaid ? lastPaid.perDay <= pace * 1.5 : run.prize > 0;
      if (run.prize > 0) verdict = c.joined ? 'stay' : 'join';
      else if (c.joined) verdict = reachable ? 'stay' : 'leave';
      else verdict = reachable && left >= 2 ? 'join' : 'skip';
      if (verdict === 'leave') reasons.push('Fora de alcance no seu ritmo: essas views rendem mais em outra campanha.');
      if (left < 2 && !c.joined) reasons.push('Termina em menos de dois dias.');
    }

    const perThousand = brought > 0 ? money((run.prize / brought) * 1000) : 0;
    out.push({
      campaignId: c.id,
      slug: c.slug,
      name: c.name,
      model: c.model,
      joined: c.joined,
      daysLeft: Math.ceil(left),
      verdict,
      expected: run.prize,
      perThousand,
      pace: round(pace),
      position: run.position,
      lastPaid,
      participants: c.participantCount,
      reasons,
      score: money(run.prize / Math.max(1, left)),
    });
  }
  const order: Record<Verdict, number> = { join: 0, leave: 1, stay: 2, skip: 3 };
  return out.sort((a, b) => order[a.verdict] - order[b.verdict] || b.score - a.score);
}

// --- Simulation --------------------------------------------------------------------------

export interface SimulationInput {
  /** Views a day in total, spread evenly over the campaigns chosen. */
  viewsPerDay: number;
  days: number;
  /** Campaign ids; empty means the ones the owner is in (else every running one). */
  campaignIds?: string[];
}

export interface Simulation {
  viewsPerDay: number;
  days: number;
  totalViews: number;
  /** BRL paid inside the simulated days. */
  earnings: number;
  /** BRL from campaigns that end later, at the same pace until they do. */
  later: number;
  campaigns: CampaignRun[];
}

export function simulate(data: ViewxData, history: ViewxPoint[], input: SimulationInput): Simulation {
  const now = Date.parse(data.takenAt);
  const days = Math.min(365, Math.max(1, Math.round(input.days)));
  const perDay = Math.max(0, input.viewsPerDay);
  const live = data.campaigns.filter((c) => running(c, now));
  const chosen = input.campaignIds?.length
    ? live.filter((c) => input.campaignIds!.includes(c.id) || input.campaignIds!.includes(c.slug))
    : live.filter((c) => c.joined).length ? live.filter((c) => c.joined) : live;
  const each = chosen.length ? perDay / chosen.length : 0;
  const campaigns = chosen.map((c) => runCampaign(c, data, history, each, days));
  const earnings = money(campaigns.filter((r) => r.paidInWindow).reduce((s, r) => s + r.prize, 0));
  const later = money(campaigns.filter((r) => !r.paidInWindow).reduce((s, r) => s + runCampaign(data.campaigns.find((c) => c.id === r.campaignId)!, data, history, each).prize, 0));
  return { viewsPerDay: round(perDay), days, totalViews: round(perDay * days), earnings, later, campaigns };
}

// --- Goals -------------------------------------------------------------------------------

export interface ViewxGoals {
  /** BRL to earn per calendar month. */
  monthlyEarnings?: number | null;
  /** Views a day on the account. */
  dailyViews?: number | null;
  /** campaignId -> position to finish at. */
  positions?: Record<string, number>;
}

export interface GoalProgress {
  kind: 'monthlyEarnings' | 'dailyViews' | 'position';
  campaignId?: string;
  label: string;
  target: number;
  current: number;
  /** 0..1 */
  progress: number;
  /** What it takes from here: BRL or views a day. */
  needPerDay: number | null;
  onTrack: boolean;
  note: string;
}

export function goalProgress(goals: ViewxGoals, data: ViewxData, history: ViewxPoint[], forecast: ViewxForecast | null): GoalProgress[] {
  const out: GoalProgress[] = [];
  const today = dayOf(data.takenAt);
  const month = today.slice(0, 7);
  const now = Date.parse(data.takenAt);

  if (goals.monthlyEarnings && goals.monthlyEarnings > 0) {
    const earned = (data.account?.earnings ?? [])
      .filter((e) => e.status !== 'cancelled' && e.createdAt && dayOf(e.createdAt).startsWith(month))
      .reduce((s, e) => s + e.amount, 0);
    const [y, m] = month.split('-').map(Number) as [number, number];
    const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const daysLeft = Math.max(1, Math.round((Date.parse(`${monthEnd}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY) + 1);
    // Prizes the forecast expects to be paid before the month ends.
    const coming = (forecast?.campaigns ?? []).filter((o) => dayOf(o.endDate) <= monthEnd).reduce((s, o) => s + o.projected.base.prize, 0);
    const target = goals.monthlyEarnings;
    out.push({
      kind: 'monthlyEarnings',
      label: 'Ganhos do mês',
      target,
      current: money(earned),
      progress: Math.min(1, earned / target),
      needPerDay: money(Math.max(0, target - earned) / daysLeft),
      onTrack: earned + coming >= target,
      note: `R$ ${n0(earned)} até agora, cerca de R$ ${n0(coming)} a mais previstos até ${monthEnd.slice(8)}/${monthEnd.slice(5, 7)}.`,
    });
  }

  if (goals.dailyViews && goals.dailyViews > 0) {
    const s = myStats(data);
    out.push({
      kind: 'dailyViews',
      label: 'Views por dia',
      target: goals.dailyViews,
      current: s.viewsPerDay7,
      progress: Math.min(1, s.viewsPerDay7 / goals.dailyViews),
      needPerDay: Math.max(0, goals.dailyViews - s.viewsPerDay7),
      onTrack: s.viewsPerDay7 >= goals.dailyViews,
      note: s.viewsPerPost30 > 0
        ? `Média dos últimos 7 dias. Com ${n0(s.viewsPerPost30)} views por post, são cerca de ${Math.ceil(goals.dailyViews / s.viewsPerPost30)} posts por dia.`
        : 'Média dos últimos 7 dias.',
    });
  }

  for (const [campaignId, target] of Object.entries(goals.positions ?? {})) {
    const c = data.campaigns.find((x) => x.id === campaignId || x.slug === campaignId);
    if (!c || !running(c, now) || !(target > 0)) continue;
    const outlook = forecast?.campaigns.find((o) => o.campaignId === c.id);
    const pace = outlook?.pace ?? 0;
    const run = runCampaign(c, data, history, pace);
    const others = othersAtEnd(c, data.boards[c.id], history, data);
    const toBeat = others[target - 1] ?? 0;
    const left = daysLeftOf(c, now);
    const need = Math.max(0, toBeat + 1 - run.viewsNow);
    const position = outlook?.position ?? data.boards[c.id]?.me?.position ?? null;
    out.push({
      kind: 'position',
      campaignId: c.id,
      label: `#${target} em ${c.name.replace(/^.* - /, '')}`,
      target,
      current: position ?? 0,
      progress: position ? Math.min(1, target / position) : 0,
      needPerDay: round(need / Math.max(left, 0.5)),
      onTrack: run.position !== null && run.position <= target,
      note: `${run.position ? `Rumo ao #${run.position}` : 'Sem posição ainda'}; o #${target} paga R$ ${n0(prizeAt(c, target))}.`,
    });
  }
  return out;
}

