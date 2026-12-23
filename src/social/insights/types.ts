/**
 * Reading back how posts did: the shapes the four platforms' readers share.
 *
 * Each platform tells different things. A number a platform does not give, or
 * that this login may not read, is null or a `missing` entry with the reason;
 * it is never shown as zero.
 */
import { PlatformError } from '../http';
import type { Platform, Tokens } from '../types';

/** One video's totals, in the same words on every platform. */
export interface VideoStats {
  videoId: string;
  url: string | null;
  title: string | null;
  caption: string | null;
  publishedAt: string | null;
  durationSec: number | null;
  thumbnailUrl: string | null;
  privacy: string | null;
  views: number | null;
  /** Accounts that saw it at least once. */
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  reposts: number | null;
  /** Followers or subscribers won by this video. */
  follows: number | null;
  watchTimeSec: number | null;
  avgWatchSec: number | null;
  /** Average share of the video watched, 0-100 (over 100 = replays). */
  avgWatchPct: number | null;
  /** Viewers who left in the first 3 seconds, 0-100. */
  skipRatePct: number | null;
  /** What the platform itself calls its other numbers, unchanged. */
  native: Record<string, unknown>;
}

export interface Missing {
  what: string;
  why: string;
}
export interface Batch {
  videos: VideoStats[];
  missing: Missing[];
}
export interface Detail {
  parts: Record<string, unknown>;
  missing: Missing[];
}
export interface Comment {
  id: string;
  text: string;
  author: string | null;
  at: string | null;
  likes: number | null;
  replies: Array<{ text: string; author: string | null; at: string | null }>;
}
export interface Who {
  externalId: string;
  handle: string | null;
}

export interface InsightReader {
  platform: Platform;
  /** Permissions the numbers need on top of the ones for posting, and what each one opens. */
  scopes: Record<string, string>;
  /** Totals of these videos. Ids the platform no longer has are left out. */
  videos(tokens: Tokens, who: Who, ids: string[]): Promise<Batch>;
  /** The account's newest videos, posted from anywhere. */
  recent(tokens: Tokens, who: Who, limit: number): Promise<Batch>;
  /** Everything else the platform tells about one video. */
  detail(tokens: Tokens, who: Who, video: VideoStats): Promise<Detail>;
  /** The account over the last `days`. */
  account(tokens: Tokens, who: Who, days: number): Promise<Detail>;
  /** Null when the platform's API gives apps no comments. */
  comments: ((tokens: Tokens, who: Who, videoId: string, limit: number) => Promise<Comment[]>) | null;
}

export const emptyStats = (videoId: string): VideoStats => ({
  videoId, url: null, title: null, caption: null, publishedAt: null, durationSec: null, thumbnailUrl: null, privacy: null,
  views: null, reach: null, likes: null, comments: null, shares: null, saves: null, reposts: null, follows: null,
  watchTimeSec: null, avgWatchSec: null, avgWatchPct: null, skipRatePct: null, native: {},
});

/** A count from an API that answers with numbers or strings; anything else is null. */
export const count = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export const round = (v: number | null, digits = 1): number | null => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);

/** The login is fine but was not given (or the app does not have) the permission. */
export function denied(err: unknown): boolean {
  if (!(err instanceof PlatformError) || /does not exist/i.test(err.message)) return false;
  return err.status === 403 || /permission|scope|insufficient/i.test(err.message);
}

/** Collects the parts of a report: one that fails becomes a reason, not the end of the report. */
export function report() {
  const parts: Record<string, unknown> = {};
  const missing: Missing[] = [];
  return {
    parts,
    missing,
    async add(name: string, work: () => Promise<unknown>) {
      try {
        const value = await work();
        if (value === null || value === undefined || (Array.isArray(value) && !value.length)) missing.push({ what: name, why: 'The platform has no data for this (too few views, or too recent).' });
        else parts[name] = value;
      } catch (err) {
        if (err instanceof PlatformError && err.authFailed) throw err;
        missing.push({ what: name, why: denied(err) ? `No permission: ${(err as Error).message}` : (err as Error).message });
      }
    },
  };
}

/** Run over a list, a few at a time. */
export async function eachOf<T>(list: T[], at: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...list];
  await Promise.all(Array.from({ length: Math.min(at, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  }));
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
