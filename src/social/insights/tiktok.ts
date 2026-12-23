/**
 * TikTok Display API: views, likes, comments and shares of the account's
 * public videos (video.list) and the account's totals (user.info.stats).
 * TikTok gives apps nothing more: no retention, audience, traffic or comments.
 */
import { request } from '../http';
import type { Tokens } from '../types';
import { count, emptyStats, report, type InsightReader, type VideoStats } from './types';

const API = 'https://open.tiktokapis.com/v2';
const FIELDS = 'id,create_time,cover_image_url,share_url,video_description,duration,title,like_count,comment_count,share_count,view_count';
interface Video { id: string; create_time?: number; cover_image_url?: string; share_url?: string; video_description?: string; duration?: number; title?: string; like_count?: number; comment_count?: number; share_count?: number; view_count?: number }
interface Answer { data?: { videos?: Video[]; cursor?: number; has_more?: boolean } }

const post = (tokens: Tokens, path: string, json: unknown) => request<Answer>(`${API}/${path}/?fields=${FIELDS}`, { headers: { authorization: `Bearer ${tokens.accessToken}` }, json }).then((r) => r.data.data ?? {});

const read = (v: Video): VideoStats => ({
  ...emptyStats(v.id),
  url: v.share_url?.split('?')[0] ?? null,
  title: v.title || null,
  caption: v.video_description ?? null,
  publishedAt: v.create_time ? new Date(v.create_time * 1000).toISOString() : null,
  durationSec: v.duration ?? null,
  thumbnailUrl: v.cover_image_url ?? null,
  privacy: 'public',
  views: count(v.view_count),
  likes: count(v.like_count),
  comments: count(v.comment_count),
  shares: count(v.share_count),
});

export const tiktokInsights: InsightReader = {
  platform: 'tiktok',
  scopes: {
    'video.list': 'views, likes, comments and shares of every public video',
    'user.info.stats': 'followers, total likes and number of videos',
  },
  async videos(tokens, _who, ids) {
    // A draft sent to the TikTok inbox has a publish id ("v_inbox_file~..."), not a video id.
    const real = ids.filter((id) => /^\d+$/.test(id));
    const videos: VideoStats[] = [];
    for (let i = 0; i < real.length; i += 20) videos.push(...((await post(tokens, 'video/query', { filters: { video_ids: real.slice(i, i + 20) } })).videos ?? []).map(read));
    return { videos, missing: [] };
  },
  async recent(tokens, _who, limit) {
    const videos: VideoStats[] = [];
    let cursor: number | undefined;
    while (videos.length < limit) {
      const page = await post(tokens, 'video/list', { max_count: Math.min(20, limit - videos.length), ...(cursor ? { cursor } : {}) });
      videos.push(...(page.videos ?? []).map(read));
      if (!page.has_more || !page.cursor) break;
      cursor = page.cursor;
    }
    return { videos, missing: [] };
  },
  async detail() {
    return { parts: {}, missing: [{ what: 'retention, audience, traffic sources, saves and reach', why: "TikTok's API does not give these to any app. They are only in TikTok Studio." }] };
  },
  async account(tokens) {
    const r = report();
    await r.add('channel', async () => {
      const { data } = await request<{ data?: { user?: Record<string, unknown> } }>(`${API}/user/info/?fields=display_name,follower_count,following_count,likes_count,video_count`, { headers: { authorization: `Bearer ${tokens.accessToken}` } });
      const u = data.data?.user;
      return u && { name: u.display_name, followers: count(u.follower_count), following: count(u.following_count), total_likes: count(u.likes_count), videos: count(u.video_count) };
    });
    r.missing.push({ what: 'daily numbers and audience', why: "TikTok's API gives only today's totals; ClipForge keeps a daily history of each video itself." });
    return r;
  },
  comments: null,
};
