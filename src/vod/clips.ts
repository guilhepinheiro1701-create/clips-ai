/**
 * Clips viewers made of the broadcast.
 *
 * Someone pressing "Clip" is the plainest evidence there is that a moment
 * was worth it — the audience did the editor's job. Neither platform offers
 * a documented "clips of this VOD" call, so this is best effort: the
 * channel's clips are listed and kept when they belong to this broadcast.
 * Where the platform says exactly where in the VOD a clip starts it is used;
 * otherwise it is worked out from when the clip was made, since a clip is
 * the last N seconds before the button was pressed.
 *
 * A failure here is never fatal: the stream is read without them, and the
 * job log says why.
 */
import type { ViewerClip, VodInfo } from './types';
import { defaultKickGetters, type HttpGetter } from './chat/kick';

const GQL_URL = 'https://gql.twitch.tv/gql';
const WEB_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';

export interface ViewerClipsResult {
  clips: ViewerClip[];
  method: string;
}

export async function fetchViewerClips(
  info: VodInfo,
  options: { signal?: AbortSignal; endpoint?: string; fetchImpl?: typeof fetch; kickBase?: string; kickGetters?: HttpGetter[] } = {},
): Promise<ViewerClipsResult> {
  if (info.platform === 'twitch') return twitchClips(info, options);
  return kickClips(info, options);
}

/** Where in the VOD a clip made at `createdAt`, lasting `duration`, starts. */
export function offsetFromCreation(startedAt: string | null, createdAt: string, duration: number): number | null {
  const s = Date.parse(startedAt ?? '');
  const c = Date.parse(createdAt);
  if (!Number.isFinite(s) || !Number.isFinite(c)) return null;
  return (c - s) / 1000 - duration;
}

function place(info: VodInfo, raw: { offset: number | null; createdAt: string; duration: number; views: number; title: string }): ViewerClip | null {
  const duration = Math.max(5, Math.min(120, raw.duration || 30));
  let start = raw.offset;
  let exact = start !== null && Number.isFinite(start);
  if (!exact) {
    start = offsetFromCreation(info.startedAt, raw.createdAt, duration);
    exact = false;
  }
  if (start === null || !Number.isFinite(start)) return null;
  if (start < -duration || start > info.durationSec) return null;
  start = Math.max(0, start);
  return { start, end: Math.min(info.durationSec, start + duration), views: Math.max(0, raw.views || 0), title: raw.title.slice(0, 140), exact };
}

// ---------------------------------------------------------------------------

const TWITCH_CLIPS_QUERY = `query ClipForgeVodClips($login: String!, $after: Cursor, $period: ClipsPeriod) {
  user(login: $login) {
    clips(first: 100, after: $after, criteria: { period: $period, sort: VIEWS_DESC }) {
      edges { cursor node { id title viewCount durationSeconds createdAt videoOffsetSeconds video { id } } }
      pageInfo { hasNextPage }
    }
  }
}`;

async function twitchClips(
  info: VodInfo,
  options: { signal?: AbortSignal; endpoint?: string; fetchImpl?: typeof fetch },
): Promise<ViewerClipsResult> {
  const login = (info.channelSlug ?? info.channel)?.toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!login) throw new Error('the VOD did not say which channel it is from');
  const doFetch = options.fetchImpl ?? fetch;
  // A recent VOD's clips are in last week's list, which is far shorter than
  // the channel's all-time one.
  const ageDays = info.startedAt ? (Date.now() - Date.parse(info.startedAt)) / 86_400_000 : Infinity;
  const period = ageDays <= 6 ? 'LAST_WEEK' : ageDays <= 29 ? 'LAST_MONTH' : 'ALL_TIME';

  const clips: ViewerClip[] = [];
  let after: string | null = null;
  for (let page = 0; page < 6; page++) {
    const res = await doFetch(options.endpoint ?? GQL_URL, {
      method: 'POST',
      headers: { 'Client-ID': WEB_CLIENT_ID, 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ query: TWITCH_CLIPS_QUERY, variables: { login, after, period } }),
      signal: options.signal,
    });
    if (!res.ok) throw new Error(`Twitch answered ${res.status}`);
    const json = (await res.json()) as {
      errors?: Array<{ message?: string }>;
      data?: { user?: { clips?: { edges?: Array<{ cursor: string; node: Record<string, unknown> }>; pageInfo?: { hasNextPage?: boolean } } } | null };
    };
    if (json.errors?.length && !json.data?.user?.clips) {
      throw new Error(`Twitch refused the clips query (${json.errors.map((e) => e.message).join('; ').slice(0, 160)})`);
    }
    const edges = json.data?.user?.clips?.edges ?? [];
    for (const { node } of edges) {
      const video = node.video as { id?: string } | null;
      if (String(video?.id ?? '') !== info.id) continue;
      const placed = place(info, {
        offset: typeof node.videoOffsetSeconds === 'number' ? node.videoOffsetSeconds : null,
        createdAt: String(node.createdAt ?? ''),
        duration: Number(node.durationSeconds ?? 30),
        views: Number(node.viewCount ?? 0),
        title: String(node.title ?? ''),
      });
      if (placed) clips.push(placed);
    }
    if (!json.data?.user?.clips?.pageInfo?.hasNextPage || !edges.length) break;
    after = edges[edges.length - 1].cursor;
  }
  return { clips, method: 'twitch-gql' };
}

async function kickClips(
  info: VodInfo,
  options: { signal?: AbortSignal; kickBase?: string; kickGetters?: HttpGetter[] },
): Promise<ViewerClipsResult> {
  const slug = info.channelSlug ?? info.channel;
  if (!slug) throw new Error('the VOD did not say which channel it is from');
  const base = (options.kickBase ?? 'https://kick.com').replace(/\/$/, '');
  const getters = options.kickGetters ?? defaultKickGetters();
  const start = Date.parse(info.startedAt ?? '');
  const endMs = Number.isFinite(start) ? start + (info.durationSec + 600) * 1000 : NaN;
  const clips: ViewerClip[] = [];
  let label = '';
  try {
    let getter: HttpGetter | null = null;
    let cursor = '0';
    for (let page = 0; page < 6; page++) {
      const url = `${base}/api/v2/channels/${encodeURIComponent(slug)}/clips?cursor=${encodeURIComponent(cursor)}&sort=date&time=all`;
      let body = '';
      if (!getter) {
        for (const g of getters) {
          const res = await g.get(url, options.signal).catch(() => null);
          if (res?.status === 200 && /^\s*[{[]/.test(res.body)) {
            getter = g;
            body = res.body;
            break;
          }
        }
        if (!getter) throw new Error('Kick refused the clips list');
        label = getter.label;
      } else {
        const res = await getter.get(url, options.signal);
        if (res.status !== 200) break;
        body = res.body;
      }
      const json = JSON.parse(body) as { clips?: Array<Record<string, unknown>>; nextCursor?: string | number | null };
      const list = json.clips ?? [];
      let older = false;
      for (const c of list) {
        const createdAt = String(c.created_at ?? '');
        const t = Date.parse(createdAt);
        if (Number.isFinite(start) && t < start) older = true;
        if (Number.isFinite(start) && (t < start || t > endMs)) continue;
        const vodStarts = typeof c.vod_starts_at === 'number' ? c.vod_starts_at : null;
        const placed = place(info, {
          offset: vodStarts,
          createdAt,
          duration: Number(c.duration ?? 30),
          views: Number(c.views ?? c.view_count ?? 0),
          title: String(c.title ?? ''),
        });
        if (placed) clips.push(placed);
      }
      // Listed newest first: once clips predate the broadcast, the rest do too.
      if (older || !json.nextCursor || !list.length) break;
      cursor = String(json.nextCursor);
    }
  } finally {
    for (const g of getters) g.close?.();
  }
  return { clips, method: `kick-api (${label || 'none'})` };
}
