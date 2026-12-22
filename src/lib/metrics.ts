/**
 * The metrics panel: views over a window, per channel, per day, and the videos
 * with the most views. Two sources, merged:
 * - Viewx (the owner's account): daily views per platform and every post sent
 *   to a championship with its views, on every platform;
 * - ClipForge's own posts: the title, and the views YouTube reports.
 * A video in both (same link) is counted once, with ClipForge's title.
 *
 * Pure and client-safe; src/services/metrics.ts feeds it, /api/metrics and the
 * MCP tools get_metrics / list_top_videos serve it.
 */
import { fillDays, dayOf } from './viewx/forecast';
import type { ViewxData } from './viewx/types';

export interface PostedVideo {
  /** ClipForge post id. */
  id: string;
  platform: string;
  title: string;
  url: string | null;
  views: number | null;
  publishedAt: string | null;
  clipId: string | null;
}

export interface MetricsVideo {
  platform: string;
  title: string | null;
  url: string | null;
  views: number;
  postedAt: string | null;
  campaign: string | null;
  clipId: string | null;
  source: 'viewx' | 'clipforge' | 'both';
}

export interface ChannelViews {
  platform: string;
  views: number;
  /** 0..1 of the window's total. */
  share: number;
  posts: number;
}

export interface Metrics {
  /** 0 = everything there is. */
  days: number;
  from: string | null;
  to: string;
  total: number;
  /** The same number of days just before, for the change. Null when there is no such history. */
  previous: number | null;
  perDay: number;
  posts: number;
  viewsPerPost: number;
  byChannel: ChannelViews[];
  daily: Array<{ date: string; views: number; byPlatform: Record<string, number> }>;
  top: MetricsVideo[];
  /** Where the numbers come from, for the screen's footnote. */
  sources: { viewx: string | null; clipforge: number };
}

/** A link reduced to what identifies the video, so the two sources match. */
export function linkKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m|vm|vt)\./, '');
    const yt = u.searchParams.get('v');
    if (yt) return `youtube:${yt}`;
    const short = host === 'youtu.be' ? u.pathname.slice(1) : u.pathname.match(/\/shorts\/([^/?]+)/)?.[1];
    if (short) return `youtube:${short}`;
    const tk = u.pathname.match(/\/video\/(\d+)/)?.[1];
    if (tk) return `tiktok:${tk}`;
    const ig = u.pathname.match(/\/(?:reel|reels|p)\/([^/?]+)/)?.[1];
    if (ig) return `instagram:${ig}`;
    return `${host}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

export function metrics(data: ViewxData | null, posts: PostedVideo[], days: number, now = new Date()): Metrics {
  const span = days > 0 ? Math.min(3650, Math.round(days)) : 0;
  const today = dayOf((data?.takenAt ?? now.toISOString()));
  const since = span > 0 ? Date.parse(`${today}T00:00:00Z`) - (span - 1) * 86_400_000 : -Infinity;
  const inWindow = (at: string | null) => span === 0 || (at !== null && Date.parse(at) >= since);

  // Days: Viewx's statement, filled so missing days count as zero.
  const allDays = data?.account ? fillDays(data.account.viewsByDay, today) : [];
  const window = span > 0 ? allDays.slice(-span) : allDays;
  const before = span > 0 && allDays.length >= span * 2 ? allDays.slice(-span * 2, -span) : null;

  // Videos: Viewx posts, then ClipForge's, merged by link.
  const names = new Map((data?.campaigns ?? []).map((c) => [c.id, c.name]));
  const videos = new Map<string, MetricsVideo>();
  for (const s of data?.account?.submissions ?? []) {
    if (!inWindow(s.createdAt)) continue;
    const key = linkKey(s.url) ?? `viewx:${s.id}`;
    const had = videos.get(key);
    // The same video in two campaigns: one video, the larger count.
    if (had && had.views >= s.views) continue;
    videos.set(key, {
      platform: (s.platform ?? 'other').toLowerCase(),
      title: null,
      url: s.url,
      views: s.views,
      postedAt: s.createdAt,
      campaign: s.campaignId ? names.get(s.campaignId) ?? null : null,
      clipId: null,
      source: 'viewx',
    });
  }
  for (const p of posts) {
    if (!inWindow(p.publishedAt)) continue;
    const key = linkKey(p.url) ?? `clipforge:${p.id}`;
    const had = videos.get(key);
    if (had) {
      videos.set(key, { ...had, title: p.title || had.title, clipId: p.clipId, views: Math.max(had.views, p.views ?? 0), source: 'both' });
    } else {
      videos.set(key, {
        platform: p.platform.toLowerCase(),
        title: p.title || null,
        url: p.url,
        views: p.views ?? 0,
        postedAt: p.publishedAt,
        campaign: null,
        clipId: p.clipId,
        source: 'clipforge',
      });
    }
  }
  const list = [...videos.values()];

  // Totals: Viewx's daily statement when there is one, else the videos' own counts.
  const fromDays = window.length > 0;
  const total = fromDays ? window.reduce((s, d) => s + d.views, 0) : list.reduce((s, v) => s + v.views, 0);
  const byPlatform = new Map<string, { views: number; posts: number }>();
  if (fromDays) for (const d of window) for (const [p, v] of Object.entries(d.byPlatform ?? {})) {
    const e = byPlatform.get(p) ?? { views: 0, posts: 0 };
    e.views += v;
    byPlatform.set(p, e);
  }
  for (const v of list) {
    const e = byPlatform.get(v.platform) ?? { views: 0, posts: 0 };
    e.posts += 1;
    if (!fromDays) e.views += v.views;
    byPlatform.set(v.platform, e);
  }
  const channelTotal = [...byPlatform.values()].reduce((s, e) => s + e.views, 0);
  const byChannel = [...byPlatform.entries()]
    .map(([platform, e]) => ({ platform, views: Math.round(e.views), share: channelTotal > 0 ? e.views / channelTotal : 0, posts: e.posts }))
    .sort((a, b) => b.views - a.views || b.posts - a.posts);

  const postCount = fromDays ? window.reduce((s, d) => s + d.posts, 0) || list.length : list.length;
  const covered = fromDays ? window.length : span || 1;
  return {
    days: span,
    from: window[0]?.date ?? (span > 0 ? new Date(since).toISOString().slice(0, 10) : null),
    to: today,
    total: Math.round(total),
    previous: before ? Math.round(before.reduce((s, d) => s + d.views, 0)) : null,
    perDay: Math.round(total / Math.max(1, covered)),
    posts: postCount,
    viewsPerPost: postCount > 0 ? Math.round(total / postCount) : 0,
    byChannel,
    daily: window.map((d) => ({ date: d.date, views: d.views, byPlatform: d.byPlatform ?? {} })),
    top: list.sort((a, b) => b.views - a.views).slice(0, 50),
    sources: { viewx: data?.account ? data.takenAt : null, clipforge: posts.length },
  };
}
