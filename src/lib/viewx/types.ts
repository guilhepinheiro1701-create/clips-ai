/**
 * What the Viewx scraper keeps (src/viewx), in a shape the Ranking screens,
 * the forecast and the MCP tools share. Client-safe: types only.
 *
 * Viewx (viewx.com.br) runs "campeonatos de cortes": brands and streamers
 * open campaigns, clippers post cuts on their own accounts, and Viewx pays by
 * leaderboard position (LEADERBOARD) or per thousand views (CPM).
 */

export type ViewxPayout = 'LEADERBOARD' | 'CPM' | 'UGC' | (string & {});

export interface ViewxPrize {
  position: number;
  /** BRL. */
  amount: number;
}

export interface ViewxCampaign {
  id: string;
  slug: string;
  name: string;
  image: string | null;
  status: string;
  type: string;
  startDate: string;
  endDate: string;
  timezone: string | null;
  model: ViewxPayout;
  /** LEADERBOARD: prize per final position, best first. */
  prizes: ViewxPrize[];
  /** CPM: BRL per 1000 views, and the campaign's limits. */
  cpm: { payRate: number; minViews: number | null; maxViewsPerPost: number | null } | null;
  budget: { value: number; spent: number; remaining: number } | null;
  participantCount: number | null;
  activePosterCount: number | null;
  platforms: string[];
  hashtags: string[];
  mentions: string[];
  /** The leaderboard period running now, if any. */
  periodId: string | null;
  periodEnd: string | null;
  /** The owner takes part (needs the account session to know). */
  joined: boolean;
}

export interface ViewxRankRow {
  position: number;
  userId: string | null;
  username: string;
  /** Profile picture URL (Viewx's CDN), when the clipper has one. */
  avatar: string | null;
  totalViews: number;
  /** Views gained since Viewx's previous count (about a day). */
  viewsGained: number | null;
  posts: number | null;
  positionChange: number | null;
  projectedPrize: number | null;
}

export interface ViewxBoard {
  campaignId: string;
  periodId: string;
  rows: ViewxRankRow[];
  /** The owner's own row, from the board or from leaderboard.getUserRank. */
  me: ViewxRankRow | null;
}

export interface ViewxEarning {
  id: string;
  amount: number;
  /** approved | pending_period | pending_info | paid | cancelled */
  status: string;
  campaign: string | null;
  createdAt: string | null;
  paidAt: string | null;
}

export interface ViewxWithdrawal {
  id: string;
  amount: number;
  status: string;
  createdAt: string | null;
  paidAt: string | null;
}

export interface ViewxDay {
  /** YYYY-MM-DD */
  date: string;
  views: number;
  posts: number;
  /** Views per platform that day (instagram, tiktok, youtube, kwai, facebook, xcom). */
  byPlatform: Record<string, number>;
}

export interface ViewxSubmission {
  id: string;
  campaignId: string | null;
  platform: string | null;
  url: string | null;
  status: string | null;
  views: number;
  createdAt: string | null;
}

export interface ViewxAccount {
  user: { id: string; username: string; name: string | null };
  balance: { available: number; incoming: number; paid: number; minimumWithdrawal: number | null };
  earnings: ViewxEarning[];
  withdrawals: ViewxWithdrawal[];
  viewsByDay: ViewxDay[];
  /** Current position and prize per joined campaign. */
  positions: Array<{ campaignId: string; position: number | null; amount: number | null }>;
  submissions: ViewxSubmission[];
  connectedAccounts: Array<{ platform: string; handle: string; status: string | null }>;
}

export interface ViewxData {
  takenAt: string;
  campaigns: ViewxCampaign[];
  /** By campaign id. */
  boards: Record<string, ViewxBoard>;
  account: ViewxAccount | null;
  /** Everything else the account answered, by procedure, as Viewx sent it. */
  extra: Record<string, unknown>;
}

/** A thin view of an older snapshot, enough to measure how fast views grow. */
export interface ViewxPoint {
  takenAt: string;
  /** campaignId -> userId|username -> totalViews */
  views: Record<string, Record<string, number>>;
  /** campaignId -> the owner's totalViews */
  mine: Record<string, number>;
}
