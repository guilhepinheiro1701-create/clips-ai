/**
 * One pass over Viewx: every public campaign with its leaderboard, and, with
 * the owner's session, their profile, balance, statement, withdrawals, daily
 * views, positions, posts and connected accounts.
 *
 * A call that fails is recorded and skipped; the pass still returns what the
 * others answered. Payment details (CPF, PIX key) are never read.
 */
import 'server-only';
import type { ViewxCampaign, ViewxData } from '@/lib/viewx/types';
import { ViewxAuthError, rpc } from './client';
import { account, board, campaign, isObj, listOf, text, type AccountAnswers } from './normalize';

/** Extra account answers kept as they come, for the MCP and future screens. */
const EXTRA: Array<[string, unknown]> = [
  ['badges.getMyBadges', {}],
  ['infractions.getMySummary', {}],
  ['design.mySubmissionCounts', {}],
  ['connectedAccounts.getActivityHeatmap', {}],
  ['connectedAccounts.getMiniRankingGlobal', {}],
  ['connectedAccounts.getMiniRankingByPlatform', {}],
  ['notifications.countUnreadNotifications', {}],
];

const RANKING_ROWS = 100;
const SUBMISSIONS_PER_CAMPAIGN = 100;

export interface ScrapeResult {
  data: ViewxData;
  scope: 'account' | 'public';
  errors: Record<string, string>;
  /** The saved session was refused: the owner must sign in again. */
  authExpired: boolean;
}

export async function scrapeViewx(cookie: string | null, now = new Date()): Promise<ScrapeResult> {
  const errors: Record<string, string> = {};
  const safe = async <T>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof ViewxAuthError && label === 'users.getCurrentUser') throw err;
      errors[label] = (err as Error).message;
      return undefined;
    }
  };

  // Public: every open campaign.
  const listed = listOf(await safe('campaigns.list', () => rpc('campaigns.list', {})));

  // The account, when there is a session that still works.
  let user: unknown;
  let authExpired = false;
  if (cookie) {
    try {
      user = await safe('users.getCurrentUser', () => rpc('users.getCurrentUser', {}, cookie));
    } catch {
      authExpired = true;
    }
  }
  const signed = Boolean(cookie && user && !authExpired);
  const me = isObj(user) ? (isObj(user.user) ? user.user : user) : {};
  const myId = text(me.id);
  const myName = text(me.username);

  const joinedRaw = signed ? listOf(await safe('campaigns.listJoined', () => rpc('campaigns.listJoined', {}, cookie))) : [];
  const joinedIds = new Set(joinedRaw.map((c) => text(isObj(c) ? (c.id ?? (isObj(c.campaign) ? c.campaign.id : null)) : null)).filter((x): x is string => Boolean(x)));

  const campaigns = new Map<string, ViewxCampaign>();
  for (const raw of [...listed, ...joinedRaw.map((c) => (isObj(c) && isObj(c.campaign) ? c.campaign : c))]) {
    const c = campaign(raw, joinedIds);
    if (c && !campaigns.has(c.id)) campaigns.set(c.id, c);
  }

  // Leaderboards: every campaign with a running period; joined ones first.
  const boards: ViewxData['boards'] = {};
  const ordered = [...campaigns.values()].sort((a, b) => Number(b.joined) - Number(a.joined));
  for (const c of ordered) {
    let periodId = c.periodId;
    if (!periodId && signed && c.joined) {
      const period = await safe(`leaderboard.getCurrentPeriod:${c.slug}`, () => rpc('leaderboard.getCurrentPeriod', { campaignId: c.id }, cookie));
      periodId = isObj(period) ? text(period.id) : null;
      if (isObj(period)) c.periodEnd = text(period.endDate) ?? c.periodEnd;
    }
    if (!periodId) continue;
    const rankings = await safe(`leaderboard.getPeriodRankingsOptimized:${c.slug}`, () =>
      rpc('leaderboard.getPeriodRankingsOptimized', { periodId, limit: RANKING_ROWS }, signed ? cookie : null),
    );
    if (rankings === undefined) continue;
    const rank = signed && c.joined ? await safe(`leaderboard.getUserRank:${c.slug}`, () => rpc('leaderboard.getUserRank', { campaignId: c.id }, cookie)) : undefined;
    boards[c.id] = board(c.id, periodId, rankings, { userId: myId, username: myName, rank });
  }

  // The account itself.
  let acct: ViewxData['account'] = null;
  const extra: Record<string, unknown> = {};
  if (signed) {
    const ask = (path: string, input: unknown = {}) => safe(path, () => rpc(path, input, cookie));
    const joined = [...campaigns.values()].filter((c) => c.joined);
    const answers: AccountAnswers = {
      user,
      balance: await ask('payments.getMyBalance'),
      withdrawalOverview: await ask('withdrawals.getMyWithdrawalOverview'),
      earnings: await ask('payments.listMyEarnings', { limit: 500 }),
      withdrawals: await ask('withdrawals.listMyWithdrawals', { limit: 100 }),
      viewsByDay: await ask('submissions.getUserViewsByDay'),
      positions: joined.length ? await ask('leaderboard.getMyPositions', { campaignIds: joined.map((c) => c.id) }) : [],
      connected: await ask('connectedAccounts.listMy'),
      submissions: [],
    };
    for (const c of joined) {
      const answer = await safe(`submissions.listMy:${c.slug}`, () =>
        rpc('submissions.listMy', { campaignId: c.id, paginationOpts: { numItems: SUBMISSIONS_PER_CAMPAIGN, cursor: null } }, cookie),
      );
      if (answer !== undefined) answers.submissions.push({ campaignId: c.id, answer });
    }
    acct = account(answers);
    for (const [path, input] of EXTRA) {
      const v = await ask(path, input);
      if (v !== undefined) extra[path] = v;
    }
  }

  return {
    data: { takenAt: now.toISOString(), campaigns: [...campaigns.values()], boards, account: acct, extra },
    scope: acct ? 'account' : 'public',
    errors,
    authExpired,
  };
}
