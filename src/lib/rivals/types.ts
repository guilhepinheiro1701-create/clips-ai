/** What the Concorrentes screens and the MCP read (src/rivals/service.ts). Client-safe. */
export const RIVAL_PLATFORMS = ['youtube', 'tiktok', 'instagram'] as const;
export type RivalPlatform = (typeof RIVAL_PLATFORMS)[number];

export interface Reading { at: string; views: number }
export interface HistoryDay { day: string; followers: number | null; views: number | null; videos: number | null }

export interface RivalVideoRow {
  videoId: string;
  url: string;
  title: string;
  tags: string[];
  thumbnailUrl: string | null;
  publishedAt: string | null;
  durationSec: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  reads: Reading[];
}

/** A video with what it says about its channel. Null = not known, never zero. */
export interface RatedVideo extends Omit<RivalVideoRow, 'reads'> {
  rivalId: string;
  rival: string;
  platform: RivalPlatform;
  /** Views against the channel's usual video: 1 = the usual, 3 = three times it. */
  outlier: number | null;
  viewsPerHour: number | null;
  engagementPct: number | null;
}

export interface RivalCard {
  id: string;
  platform: RivalPlatform;
  handle: string;
  name: string;
  url: string;
  avatarUrl: string | null;
  followers: number | null;
  totalViews: number | null;
  videoCount: number | null;
  /** Won in the window, once there are readings on both ends. */
  followersGained: number | null;
  viewsGained: number | null;
  note: string;
  alerts: boolean;
  readAt: string | null;
  error: string | null;
  /** Within the window. */
  posts: number;
  postsPerWeek: number | null;
  usualViews: number | null;
  best: RatedVideo | null;
}

export interface Insight { label: string; videos: number; againstUsual: number; weak: boolean }
export interface Insights {
  videos: number;
  hours: Insight[];
  weekdays: Insight[];
  durations: Insight[];
  titleLengths: Insight[];
  hashtags: Insight[];
  words: Insight[];
}

export interface Mine { platform: RivalPlatform; posts: number; postsPerWeek: number; usualViews: number | null }

export interface RivalReport {
  days: number;
  rivals: RivalCard[];
  /** The videos that beat their own channel the most, best first. */
  videos: RatedVideo[];
  insights: Insights;
  /** Words winning on the followed channels that the owner's titles have not used in the window. */
  gaps: Insight[];
  mine: Mine[];
  /** What each network needs before it can be read. */
  networks: Array<{ platform: RivalPlatform; ready: boolean; why: string | null }>;
  lastReadAt: string | null;
}

export interface RivalDetail { days: number; rival: RivalCard; history: HistoryDay[]; videos: RatedVideo[]; insights: Insights }

export interface TitleCheck { title: string; score: number; checks: Array<{ ok: boolean; points: number; of: number; text: string }> }

export interface Research {
  query: string;
  days: number;
  /** 0-100, estimated from the videos found. Google does not publish search volume. */
  demand: number;
  competition: number;
  opportunity: number;
  medianViewsPerDay: number | null;
  smallChannels: number;
  suggestions: string[];
  words: Insight[];
  videos: Array<{ videoId: string; url: string; title: string; thumbnailUrl: string | null; channel: string; channelId: string; subscribers: number | null; views: number; publishedAt: string; durationSec: number | null; viewsPerDay: number; viewsPerSubscriber: number | null }>;
  /** Channels that show up, to follow. */
  channels: Array<{ channelId: string; name: string; subscribers: number | null; videos: number; views: number; followed: boolean }>;
  readAt: string;
}
