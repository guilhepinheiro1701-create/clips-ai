/**
 * Instagram and Facebook insights, through the Graph API.
 *
 * Meta renames and retires metrics several times a year and refuses a whole
 * request over one name it no longer knows. So names are asked for together,
 * then one by one if that fails, and a refused name is not asked again until
 * the server restarts.
 */
import { PlatformError, request } from '../http';
import type { Tokens } from '../types';
import { count, daysAgo, denied, eachOf, emptyStats, report, round, type InsightReader, type Missing, type VideoStats } from './types';

const GRAPH = 'https://graph.facebook.com/v25.0';

export const graph = async <T>(tokens: Tokens, path: string, params: Record<string, string | number> = {}): Promise<T> => {
  const q = new URLSearchParams({ access_token: tokens.accessToken });
  for (const [k, v] of Object.entries(params)) q.set(k, String(v));
  return (await request<T>(`${GRAPH}/${path}?${q}`)).data;
};

interface Metric {
  name: string;
  values?: Array<{ value?: unknown; end_time?: string }>;
  total_value?: { value?: unknown; breakdowns?: Array<{ dimension_keys?: string[]; results?: Array<{ dimension_values?: string[]; value?: unknown }> }> };
}

/** The number, the days, or the breakdown a metric came with. */
export function metricValue(m: Metric): unknown {
  const broken = m.total_value?.breakdowns?.[0]?.results;
  if (broken) return Object.fromEntries(broken.map((r) => [(r.dimension_values ?? []).join(' / '), r.value]));
  if (m.total_value) return m.total_value.value;
  const values = m.values ?? [];
  return values.length > 1 ? values.map((v) => ({ day: v.end_time?.slice(0, 10), value: v.value })) : values[0]?.value;
}

const refused = new Set<string>();
export const forgetRefused = () => refused.clear();

/** Metrics by name. `where` says which kind of object they belong to, to remember what it refuses. */
export async function insights(tokens: Tokens, path: string, where: string, names: string[], params: Record<string, string | number> = {}): Promise<Record<string, unknown>> {
  const wanted = names.filter((n) => !refused.has(`${where}:${n}`));
  if (!wanted.length) return {};
  const ask = async (metric: string[]) => Object.fromEntries(((await graph<{ data?: Metric[] }>(tokens, path, { ...params, metric: metric.join(',') })).data ?? []).map((m) => [m.name, metricValue(m)]).filter(([, v]) => v !== undefined));
  try {
    return await ask(wanted);
  } catch (err) {
    // Only a refused request is worth asking in pieces; a login, permission or network failure is not.
    if (!(err instanceof PlatformError) || err.status !== 400 || err.authFailed || denied(err) || /does not exist|limit reached/i.test(err.message) || wanted.length === 1) throw err;
  }
  const out: Record<string, unknown> = {};
  let last: unknown;
  await eachOf(wanted, 3, async (name) => {
    try {
      Object.assign(out, await ask([name]));
    } catch (err) {
      last = err;
      if (err instanceof PlatformError && err.status === 400 && /valid insights metric|metric\[\d+\] must be|not support|nonexisting|no longer/i.test(err.message)) refused.add(`${where}:${name}`);
    }
  });
  if (!Object.keys(out).length && last) throw last;
  return out;
}

const ms = (v: unknown) => (count(v) === null ? null : Math.round(count(v)! / 100) / 10);
const sum = (v: unknown): number | null => (v && typeof v === 'object' ? Object.values(v).reduce<number>((s, n) => s + (count(n) ?? 0), 0) : count(v));

// --- Instagram ---------------------------------------------------------------

const IG_FIELDS = 'id,caption,timestamp,permalink,media_type,media_product_type,thumbnail_url,like_count,comments_count';
const IG_METRICS = ['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'reposts', 'total_interactions', 'ig_reels_avg_watch_time', 'ig_reels_video_view_total_time', 'reels_skip_rate', 'crossposted_views', 'facebook_views', 'follows', 'profile_visits'];
interface IgMedia { id: string; caption?: string; timestamp?: string; permalink?: string; media_type?: string; media_product_type?: string; thumbnail_url?: string; like_count?: number; comments_count?: number }

async function igInsights(tokens: Tokens, media: IgMedia[]): Promise<{ videos: VideoStats[]; missing: Missing[] }> {
  const videos: VideoStats[] = [];
  let why: string | null = null;
  await eachOf(media, 4, async (m) => {
    let n: Record<string, unknown> = {};
    if (!why) {
      try {
        n = await insights(tokens, `${m.id}/insights`, `ig:${m.media_product_type ?? ''}`, IG_METRICS);
      } catch (err) {
        if (err instanceof PlatformError && err.authFailed) throw err;
        if (denied(err)) why = (err as Error).message;
        else n = { error: (err as Error).message };
      }
    }
    videos.push({
      ...emptyStats(m.id),
      url: m.permalink ?? null, caption: m.caption ?? null, publishedAt: m.timestamp ? new Date(m.timestamp).toISOString() : null, thumbnailUrl: m.thumbnail_url ?? null, privacy: 'public',
      views: count(n.views), reach: count(n.reach), likes: count(n.likes) ?? count(m.like_count), comments: count(n.comments) ?? count(m.comments_count), shares: count(n.shares), saves: count(n.saved), reposts: count(n.reposts), follows: count(n.follows),
      watchTimeSec: ms(n.ig_reels_video_view_total_time), avgWatchSec: ms(n.ig_reels_avg_watch_time), skipRatePct: round(count(n.reels_skip_rate)),
      native: { media_product_type: m.media_product_type ?? null, ...n },
    });
  });
  return { videos, missing: why ? [{ what: 'views, reach, watch time, shares and saves', why: `No permission: ${why}` }] : [] };
}

export const instagramInsights: InsightReader = {
  platform: 'instagram',
  scopes: {
    instagram_manage_insights: 'views, reach, watch time, skip rate, shares and saves of each Reel, and the audience',
    instagram_manage_comments: 'the text of the comments',
  },
  async videos(tokens, _who, ids) {
    const media: IgMedia[] = [];
    await eachOf(ids, 4, async (id) => {
      try {
        media.push(await graph<IgMedia>(tokens, id, { fields: IG_FIELDS }));
      } catch (err) {
        // Deleted on Instagram: leave it out.
        if (!(err instanceof PlatformError) || err.authFailed || !/does not exist/i.test(err.message)) throw err;
      }
    });
    return igInsights(tokens, media);
  },
  async recent(tokens, who, limit) {
    const { data = [] } = await graph<{ data?: IgMedia[] }>(tokens, `${who.externalId}/media`, { fields: IG_FIELDS, limit: Math.min(100, limit) });
    return igInsights(tokens, data.filter((m) => m.media_type === 'VIDEO'));
  },
  async detail() {
    return { parts: {}, missing: [{ what: 'retention curve, traffic sources and audience of one Reel', why: "Instagram's API gives only the average watch time and the skip rate per Reel. The curve is in the Instagram app." }] };
  },
  async account(tokens, who, days) {
    const r = report();
    const span = Math.min(30, days);
    const path = `${who.externalId}/insights`;
    const range = { since: Math.floor(daysAgo(span).getTime() / 1000), until: Math.floor(Date.now() / 1000) };
    const total = (names: string[], extra: Record<string, string> = {}) => insights(tokens, path, `ig-user:${extra.breakdown ?? ''}`, names, { period: 'day', metric_type: 'total_value', ...range, ...extra });
    const people = (metric: string, breakdown: string) => r.add(`${metric}_by_${breakdown}`, async () => (await insights(tokens, path, `ig-people:${breakdown}`, [metric], { period: 'lifetime', timeframe: 'last_30_days', metric_type: 'total_value', breakdown }))[metric]);
    await Promise.all([
      r.add('channel', async () => {
        const c = await graph<Record<string, unknown>>(tokens, who.externalId, { fields: 'username,name,followers_count,follows_count,media_count' });
        return { username: c.username, name: c.name, followers: count(c.followers_count), following: count(c.follows_count), posts: count(c.media_count) };
      }),
      r.add('totals', () => total(['views', 'reach', 'accounts_engaged', 'total_interactions', 'likes', 'comments', 'shares', 'saves', 'reposts', 'replies', 'profile_links_taps', 'profile_views'])),
      r.add('views_by_kind_of_post', async () => (await total(['views'], { breakdown: 'media_product_type' })).views),
      r.add('views_by_followers_or_not', async () => (await total(['views'], { breakdown: 'follower_type' })).views),
      r.add('reach_by_followers_or_not', async () => (await total(['reach'], { breakdown: 'follow_type' })).reach),
      r.add('follows_and_unfollows', async () => (await total(['follows_and_unfollows'], { breakdown: 'follow_type' })).follows_and_unfollows),
      r.add('daily_reach_and_new_followers', () => insights(tokens, path, 'ig-user-days', ['reach', 'follower_count'], { period: 'day', ...range })),
      r.add('hours_followers_are_online', async () => (await insights(tokens, path, 'ig-user-online', ['online_followers'], { period: 'lifetime' })).online_followers),
      ...['age', 'gender', 'country', 'city'].flatMap((b) => [people('follower_demographics', b), people('engaged_audience_demographics', b)]),
    ]);
    if (days > span) r.missing.push({ what: `days beyond the last ${span}`, why: 'Instagram answers at most 30 days at a time.' });
    return r;
  },
  async comments(tokens, _who, videoId, limit) {
    const { data = [] } = await graph<{ data?: Array<{ id: string; text?: string; username?: string; timestamp?: string; like_count?: number; replies?: { data?: Array<{ text?: string; username?: string; timestamp?: string }> } }> }>(
      tokens, `${videoId}/comments`, { fields: 'id,text,username,timestamp,like_count,replies{text,username,timestamp}', limit: Math.min(100, limit) });
    return data.map((c) => ({ id: c.id, text: c.text ?? '', author: c.username ?? null, at: c.timestamp ?? null, likes: count(c.like_count), replies: (c.replies?.data ?? []).map((x) => ({ text: x.text ?? '', author: x.username ?? null, at: x.timestamp ?? null })) }));
  },
};

// --- Facebook ----------------------------------------------------------------

const FB_FIELDS = 'id,description,title,created_time,permalink_url,length,picture,views,post_id';
const FB_METRICS = ['fb_reels_total_plays', 'blue_reels_play_count', 'fb_reels_replay_count', 'post_video_avg_time_watched', 'post_video_view_time', 'post_video_followers', 'post_video_social_actions', 'post_video_likes_by_reaction_type', 'post_video_retention_graph', 'post_total_media_view_unique'];
interface FbVideo { id: string; description?: string; title?: string; created_time?: string; permalink_url?: string; length?: number; picture?: string; views?: number; post_id?: string; likes?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } } }

/** Facebook's retention graph: { "0": 1, "1": 0.93, ... }, one key per step of the video. */
export function readFacebookRetention(graphed: unknown, durationSec: number | null) {
  if (!graphed || typeof graphed !== 'object') return null;
  const entries = Object.entries(graphed).map(([k, v]) => [Number(k), Number(v)] as const).filter(([k, v]) => Number.isFinite(k) && Number.isFinite(v)).sort((a, b) => a[0] - b[0]);
  if (entries.length < 2) return null;
  const scale = entries.some(([, v]) => v > 1.5) ? 1 : 100;
  const last = entries.at(-1)![0];
  return entries.map(([k, v]) => ({ at_pct: Math.round((k / last) * 100), at_sec: durationSec ? round((k / last) * durationSec) : null, watching_pct: round(v * scale) }));
}

async function fbInsights(tokens: Tokens, list: FbVideo[]): Promise<{ videos: VideoStats[]; missing: Missing[] }> {
  const videos: VideoStats[] = [];
  let why: string | null = null;
  await eachOf(list, 4, async (v) => {
    let n: Record<string, unknown> = {};
    if (!why) {
      try {
        n = await insights(tokens, `${v.id}/video_insights`, 'fb-reel', FB_METRICS);
      } catch (err) {
        if (err instanceof PlatformError && err.authFailed) throw err;
        if (denied(err)) why = (err as Error).message;
        else n = { error: (err as Error).message };
      }
    }
    const actions = (n.post_video_social_actions ?? {}) as Record<string, unknown>;
    const avg = ms(n.post_video_avg_time_watched);
    const permalink = v.permalink_url ?? `/reel/${v.id}`;
    videos.push({
      ...emptyStats(v.id),
      url: permalink.startsWith('http') ? permalink : `https://www.facebook.com${permalink}`, title: v.title ?? null, caption: v.description ?? null, publishedAt: v.created_time ? new Date(v.created_time).toISOString() : null, durationSec: v.length ?? null, thumbnailUrl: v.picture ?? null, privacy: 'public',
      views: count(n.fb_reels_total_plays) ?? count(n.blue_reels_play_count) ?? count(v.views), reach: count(n.post_total_media_view_unique),
      likes: sum(n.post_video_likes_by_reaction_type) ?? count(v.likes?.summary?.total_count), comments: count(actions.COMMENT) ?? count(v.comments?.summary?.total_count), shares: count(actions.SHARE), follows: count(n.post_video_followers),
      watchTimeSec: ms(n.post_video_view_time), avgWatchSec: avg, avgWatchPct: avg !== null && v.length ? round((avg / v.length) * 100) : null,
      native: { ...n, post_id: v.post_id ?? null },
    });
  });
  return { videos, missing: why ? [{ what: 'watch time, retention, shares and followers won', why: `No permission: ${why}` }] : [] };
}

/** Likes and comments need one more permission than the rest: ask with them, then without. */
async function fbRead<T>(ask: (fields: string) => Promise<T>): Promise<T> {
  try {
    return await ask(`${FB_FIELDS},likes.limit(0).summary(true),comments.limit(0).summary(true)`);
  } catch (err) {
    if (!(err instanceof PlatformError) || err.authFailed || /does not exist/i.test(err.message)) throw err;
    return ask(FB_FIELDS);
  }
}

export const facebookInsights: InsightReader = {
  platform: 'facebook',
  scopes: {
    read_insights: 'plays, watch time, retention, reactions and followers won per Reel, and the Page numbers',
    pages_read_user_content: 'the text of the comments',
  },
  async videos(tokens, _who, ids) {
    const list: FbVideo[] = [];
    await eachOf(ids, 4, async (id) => {
      try {
        list.push(await fbRead((fields) => graph<FbVideo>(tokens, id, { fields })));
      } catch (err) {
        if (!(err instanceof PlatformError) || err.authFailed || !/does not exist/i.test(err.message)) throw err;
      }
    });
    return fbInsights(tokens, list);
  },
  async recent(tokens, who, limit) {
    const { data = [] } = await fbRead((fields) => graph<{ data?: FbVideo[] }>(tokens, `${who.externalId}/video_reels`, { fields, limit: Math.min(100, limit) }));
    return fbInsights(tokens, data);
  },
  async detail(_tokens, _who, video) {
    const r = report();
    await r.add('retention', async () => readFacebookRetention(video.native.post_video_retention_graph, video.durationSec));
    r.missing.push({ what: 'traffic sources and audience of one Reel', why: "Facebook's API does not give these per Reel." });
    return r;
  },
  async account(tokens, who, days) {
    const r = report();
    const range = { since: Math.floor(daysAgo(Math.min(90, days)).getTime() / 1000), until: Math.floor(Date.now() / 1000) };
    await Promise.all([
      r.add('channel', async () => {
        const c = await graph<Record<string, unknown>>(tokens, who.externalId, { fields: 'name,followers_count,fan_count' });
        return { name: c.name, followers: count(c.followers_count), likes: count(c.fan_count) };
      }),
      r.add('daily', () => insights(tokens, `${who.externalId}/insights`, 'fb-page', ['page_media_view', 'page_total_media_view_unique', 'page_post_engagements', 'page_follows', 'page_daily_follows_unique', 'page_daily_unfollows_unique', 'page_video_views', 'page_video_view_time', 'page_views_total', 'page_actions_post_reactions_total'], { period: 'day', ...range })),
    ]);
    if (days > 90) r.missing.push({ what: 'days beyond the last 90', why: 'Facebook answers at most about 90 days at a time.' });
    return r;
  },
  async comments(tokens, _who, videoId, limit) {
    const { data = [] } = await graph<{ data?: Array<{ id: string; message?: string; created_time?: string; like_count?: number; from?: { name?: string }; comments?: { data?: Array<{ message?: string; created_time?: string; from?: { name?: string } }> } }> }>(
      tokens, `${videoId}/comments`, { fields: 'id,message,created_time,like_count,from,comments{message,created_time,from}', limit: Math.min(100, limit) });
    return data.map((c) => ({ id: c.id, text: c.message ?? '', author: c.from?.name ?? null, at: c.created_time ?? null, likes: count(c.like_count), replies: (c.comments?.data ?? []).map((x) => ({ text: x.message ?? '', author: x.from?.name ?? null, at: x.created_time ?? null })) }));
  },
};
