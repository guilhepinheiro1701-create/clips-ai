/**
 * YouTube: totals from the Data API (videos.list, 1 quota unit per 50), the
 * rest from the YouTube Analytics API v2 (reports.query), which has to be
 * enabled in the same Google Cloud project. Analytics runs 2-3 days behind.
 */
import { request } from '../http';
import type { Tokens } from '../types';
import { count, daysAgo, denied, emptyStats, isoDay, report, round, type Batch, type InsightReader, type Missing, type VideoStats } from './types';

const DATA = 'https://www.googleapis.com/youtube/v3';
const ANALYTICS = 'https://youtubeanalytics.googleapis.com/v2/reports';
const auth = (t: Tokens) => ({ headers: { authorization: `Bearer ${t.accessToken}` } });

/** "PT1M3S" in seconds. */
export function isoSeconds(d: string | undefined): number | null {
  const m = d?.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return m ? Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0) : null;
}

export interface YoutubeQuery {
  metrics: string;
  dimensions?: string;
  filters?: string;
  sort?: string;
  startDate: string;
  endDate: string;
  maxResults?: number;
}

/** One Analytics report as rows of { column: value }. */
export async function queryYoutube(tokens: Tokens, q: YoutubeQuery): Promise<Array<Record<string, string | number>>> {
  const params = new URLSearchParams({ ids: 'channel==MINE', metrics: q.metrics, startDate: q.startDate, endDate: q.endDate });
  for (const key of ['dimensions', 'filters', 'sort', 'maxResults'] as const) if (q[key]) params.set(key, String(q[key]));
  const { data } = await request<{ columnHeaders?: Array<{ name: string }>; rows?: Array<Array<string | number>> }>(`${ANALYTICS}?${params}`, auth(tokens));
  return (data.rows ?? []).map((row) => Object.fromEntries(row.map((v, i) => [data.columnHeaders?.[i]?.name ?? String(i), v])));
}

const CORE = 'views,engagedViews,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes,dislikes,comments,shares';
const SHORT = 'views,estimatedMinutesWatched';

interface Item {
  id: string;
  snippet?: { title?: string; description?: string; publishedAt?: string; tags?: string[]; categoryId?: string; thumbnails?: Record<string, { url?: string }> };
  contentDetails?: { duration?: string };
  statistics?: Record<string, string>;
  status?: { privacyStatus?: string };
}

async function videos(tokens: Tokens, ids: string[]): Promise<Batch> {
  const found: VideoStats[] = [];
  const missing: Missing[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const { data } = await request<{ items?: Item[] }>(`${DATA}/videos?part=snippet,contentDetails,statistics,status&id=${ids.slice(i, i + 50).map(encodeURIComponent).join(',')}`, auth(tokens));
    for (const v of data.items ?? []) {
      found.push({
        ...emptyStats(v.id),
        url: `https://www.youtube.com/shorts/${v.id}`,
        title: v.snippet?.title ?? null,
        caption: v.snippet?.description ?? null,
        publishedAt: v.snippet?.publishedAt ?? null,
        durationSec: isoSeconds(v.contentDetails?.duration),
        thumbnailUrl: v.snippet?.thumbnails?.high?.url ?? v.snippet?.thumbnails?.default?.url ?? null,
        privacy: v.status?.privacyStatus ?? null,
        views: count(v.statistics?.viewCount),
        likes: count(v.statistics?.likeCount),
        comments: count(v.statistics?.commentCount),
        native: { tags: v.snippet?.tags ?? [], categoryId: v.snippet?.categoryId ?? null },
      });
    }
  }
  if (!found.length) return { videos: found, missing };
  const byId = new Map(found.map((v) => [v.videoId, v]));
  try {
    const first = found.map((v) => v.publishedAt ?? '').filter(Boolean).sort()[0]?.slice(0, 10) ?? '2005-02-14';
    for (let i = 0; i < found.length; i += 200) {
      const rows = await queryYoutube(tokens, {
        metrics: CORE, dimensions: 'video', filters: `video==${found.slice(i, i + 200).map((v) => v.videoId).join(',')}`, sort: '-views', maxResults: 200, startDate: first, endDate: isoDay(new Date()),
      });
      for (const r of rows) {
        const v = byId.get(String(r.video));
        if (!v) continue;
        v.shares = count(r.shares);
        v.follows = count(r.subscribersGained);
        v.watchTimeSec = Math.round(Number(r.estimatedMinutesWatched) * 60);
        v.avgWatchSec = count(r.averageViewDuration);
        v.avgWatchPct = round(count(r.averageViewPercentage));
        Object.assign(v.native, { engagedViews: count(r.engagedViews), dislikes: count(r.dislikes), subscribersLost: count(r.subscribersLost), analyticsViews: count(r.views) });
      }
    }
  } catch (err) {
    missing.push({ what: 'watch time, retention, shares and subscribers', why: denied(err) ? `YouTube Analytics refused: ${(err as Error).message}` : (err as Error).message });
  }
  return { videos: found, missing };
}

/** The retention curve in seconds of the video, with what stands out in it. */
export function readRetention(rows: Array<Record<string, string | number>>, durationSec: number | null) {
  if (!rows.length) return null;
  const at = (ratio: number) => (durationSec ? Math.round(ratio * durationSec * 10) / 10 : null);
  const points = rows.map((r) => ({
    at_pct: Math.round(Number(r.elapsedVideoTimeRatio) * 100),
    at_sec: at(Number(r.elapsedVideoTimeRatio)),
    watching_pct: Math.round(Number(r.audienceWatchRatio) * 1000) / 10,
    against_similar_videos: Math.round(Number(r.relativeRetentionPerformance) * 100) / 100,
  }));
  const drops = points.slice(1).map((p, i) => ({ from_sec: points[i]!.at_sec, to_sec: p.at_sec, from_pct: points[i]!.at_pct, to_pct: p.at_pct, lost_pct: Math.round((points[i]!.watching_pct - p.watching_pct) * 10) / 10 }));
  const near = (sec: number) => (durationSec && durationSec > sec ? points.reduce((best, p) => (Math.abs((p.at_sec ?? 0) - sec) < Math.abs((best.at_sec ?? 0) - sec) ? p : best)).watching_pct : null);
  return {
    watching_at_3s_pct: near(3),
    watching_at_half_pct: points[Math.floor(points.length / 2)]!.watching_pct,
    watching_at_end_pct: points.at(-1)!.watching_pct,
    biggest_drops: [...drops].sort((a, b) => b.lost_pct - a.lost_pct).filter((d) => d.lost_pct > 0).slice(0, 5),
    replayed_parts: drops.filter((d) => d.lost_pct < -1).map((d) => ({ from_sec: d.from_sec, to_sec: d.to_sec, gained_pct: -d.lost_pct })).slice(0, 5),
    curve: points,
  };
}

/** The breakdowns a video and the whole channel share. */
function breakdowns(r: ReturnType<typeof report>, tokens: Tokens, range: { startDate: string; endDate: string }, video?: string) {
  const filter = (extra?: string) => [video && `video==${video}`, extra].filter(Boolean).join(';') || undefined;
  const ask = (q: Omit<YoutubeQuery, 'startDate' | 'endDate'>, extra?: string) => queryYoutube(tokens, { ...q, ...range, filters: filter(extra) });
  const source = (type: string) => ask({ metrics: SHORT, dimensions: 'insightTrafficSourceDetail', sort: '-views', maxResults: 25 }, `insightTrafficSourceType==${type}`);
  return [
    r.add('daily', () => ask({ metrics: 'views,engagedViews,estimatedMinutesWatched,averageViewPercentage,likes,comments,shares,subscribersGained', dimensions: 'day', sort: 'day' })),
    r.add('traffic_sources', () => ask({ metrics: SHORT, dimensions: 'insightTrafficSourceType', sort: '-views' })),
    r.add('search_terms', () => source('YT_SEARCH')),
    r.add('external_sites', () => source('EXT_URL')),
    r.add('countries', () => ask({ metrics: `${SHORT},averageViewDuration,averageViewPercentage`, dimensions: 'country', sort: '-views', maxResults: 25 })),
    r.add('devices', () => ask({ metrics: SHORT, dimensions: 'deviceType', sort: '-views' })),
    r.add('operating_systems', () => ask({ metrics: SHORT, dimensions: 'operatingSystem', sort: '-views' })),
    r.add('playback_places', () => ask({ metrics: SHORT, dimensions: 'insightPlaybackLocationType', sort: '-views' })),
    r.add('subscribers_or_not', () => ask({ metrics: `${SHORT},averageViewPercentage`, dimensions: 'subscribedStatus' })),
    r.add('age_and_gender_pct', () => ask({ metrics: 'viewerPercentage', dimensions: 'ageGroup,gender' })),
    r.add('shared_through', () => ask({ metrics: 'shares', dimensions: 'sharingService', sort: '-shares' })),
    r.add('thumbnail', () => ask({ metrics: 'videoThumbnailImpressions,videoThumbnailImpressionsClickRate' })),
    r.add('revenue', () => ask({ metrics: 'estimatedRevenue,estimatedAdRevenue,grossRevenue,monetizedPlaybacks,playbackBasedCpm,adImpressions,cpm' })),
  ];
}

export const youtubeInsights: InsightReader = {
  platform: 'youtube',
  scopes: {
    'https://www.googleapis.com/auth/yt-analytics.readonly': 'watch time, retention curve, traffic sources, countries, audience, subscribers per video',
    'https://www.googleapis.com/auth/yt-analytics-monetary.readonly': 'estimated revenue and CPM (monetised channels only)',
  },
  videos: (tokens, _who, ids) => videos(tokens, ids),
  async recent(tokens, who, limit) {
    // The uploads playlist of channel UCxxxx is UUxxxx.
    const ids: string[] = [];
    let page = '';
    while (ids.length < limit) {
      const { data } = await request<{ nextPageToken?: string; items?: Array<{ contentDetails?: { videoId?: string } }> }>(
        `${DATA}/playlistItems?part=contentDetails&maxResults=${Math.min(50, limit - ids.length)}&playlistId=UU${who.externalId.slice(2)}${page && `&pageToken=${page}`}`, auth(tokens));
      ids.push(...(data.items ?? []).map((i) => i.contentDetails?.videoId).filter((id): id is string => Boolean(id)));
      page = data.nextPageToken ?? '';
      if (!page) break;
    }
    return videos(tokens, ids);
  },
  async detail(tokens, _who, video) {
    const r = report();
    const range = { startDate: (video.publishedAt ?? daysAgo(365).toISOString()).slice(0, 10), endDate: isoDay(new Date()) };
    await Promise.all([
      r.add('retention', async () => readRetention(await queryYoutube(tokens, { metrics: 'audienceWatchRatio,relativeRetentionPerformance', dimensions: 'elapsedVideoTimeRatio', filters: `video==${video.videoId}`, ...range }), video.durationSec)),
      ...breakdowns(r, tokens, range, video.videoId),
    ]);
    return r;
  },
  async account(tokens, _who, days) {
    const r = report();
    const range = { startDate: isoDay(daysAgo(days)), endDate: isoDay(new Date()) };
    await Promise.all([
      r.add('channel', async () => {
        const { data } = await request<{ items?: Array<{ snippet?: { title?: string; publishedAt?: string }; statistics?: Record<string, string> }> }>(`${DATA}/channels?part=snippet,statistics&mine=true`, auth(tokens));
        const c = data.items?.[0];
        return c && { name: c.snippet?.title, since: c.snippet?.publishedAt, subscribers: count(c.statistics?.subscriberCount), total_views: count(c.statistics?.viewCount), videos: count(c.statistics?.videoCount) };
      }),
      r.add('totals', async () => (await queryYoutube(tokens, { metrics: CORE, ...range }))[0]),
      r.add('totals_before', async () => (await queryYoutube(tokens, { metrics: CORE, startDate: isoDay(daysAgo(days * 2 + 1)), endDate: isoDay(daysAgo(days + 1)) }))[0]),
      r.add('shorts_and_long', () => queryYoutube(tokens, { metrics: 'views,estimatedMinutesWatched,averageViewPercentage', dimensions: 'creatorContentType', ...range })),
      r.add('top_videos', () => queryYoutube(tokens, { metrics: CORE, dimensions: 'video', sort: '-views', maxResults: 25, ...range })),
      ...breakdowns(r, tokens, range),
    ]);
    return r;
  },
  async comments(tokens, _who, videoId, limit) {
    const { data } = await request<{ items?: Array<{ id: string; snippet?: { topLevelComment?: { snippet?: YtComment } }; replies?: { comments?: Array<{ snippet?: YtComment }> } }> }>(
      `${DATA}/commentThreads?part=snippet,replies&order=relevance&textFormat=plainText&maxResults=${Math.min(100, limit)}&videoId=${encodeURIComponent(videoId)}`, auth(tokens));
    const read = (c?: YtComment) => ({ text: c?.textDisplay ?? '', author: c?.authorDisplayName ?? null, at: c?.publishedAt ?? null });
    return (data.items ?? []).map((t) => ({ id: t.id, ...read(t.snippet?.topLevelComment?.snippet), likes: count(t.snippet?.topLevelComment?.snippet?.likeCount), replies: (t.replies?.comments ?? []).map((c) => read(c.snippet)) }));
  },
};
interface YtComment { textDisplay?: string; authorDisplayName?: string; publishedAt?: string; likeCount?: number }
