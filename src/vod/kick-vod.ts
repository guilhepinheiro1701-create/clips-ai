/**
 * Kick VODs through Kick's current web API.
 *
 * In mid-2026 Kick changed how VOD ids are made, and the endpoint yt-dlp's
 * extractor reads (`kick.com/api/v1/video/{id}`) now answers 404 for them —
 * yt-dlp issues #17284 / #17428, fix pending in PR #17322. This follows what
 * Kick's own player does, as that PR does:
 *
 *   POST web.kick.com/api/v1/stream/{id}/playback  → the HLS URL, the creator
 *   GET  web.kick.com/api/v1/channels/{creator}/videos → title, length, start…
 *
 * and returns the metadata in the shape yt-dlp would have, so the rest of the
 * importer does not care which way it came.
 */
import type { HttpGetter, HttpRequestInit } from './chat/kick';
import { defaultKickGetters } from './chat/kick';
import type { VodRef } from './url';

export class KickVodError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
    /** Kick's bot protection refused the request, rather than the VOD being missing. */
    readonly blocked = false,
  ) {
    super(message);
    this.name = 'KickVodError';
  }
}

export interface KickVodSource {
  /** Master (or media) playlist of the VOD. Short-lived: resolve again before each download. */
  playlistUrl: string;
  creatorId: string;
  /** yt-dlp-shaped metadata, for vodInfoFromMetadata. */
  meta: Record<string, unknown>;
}

const PLAYBACK_BODY = JSON.stringify({
  video_player: { player: {} },
  video_session: {},
  user_session: { non_personalised_ads: true },
});

/**
 * One request through the getter chain: a plain client first, then yt-dlp's
 * impersonating one. Kick's bot protection answers clients it does not take
 * for a browser with a 403 — sometimes a Cloudflare page, sometimes JSON
 * (`{"error":"Request blocked by security policy.","reference":…}`) — and
 * either way the next client is tried. Any other answer, a 404 with Kick's
 * error object included, ends the chain: that is Kick talking about the VOD.
 */
async function request(
  getters: HttpGetter[],
  url: string,
  init: HttpRequestInit | undefined,
  signal?: AbortSignal,
): Promise<{ status: number; json: unknown }> {
  const refusals: string[] = [];
  let blockedStatus: number | null = null;
  for (const getter of getters) {
    try {
      const res = await getter.get(url, signal, init);
      const body = res.body.trim();
      let json: unknown = undefined;
      if (body.startsWith('{') || body.startsWith('[')) {
        try {
          json = JSON.parse(body);
        } catch {
          // Not JSON after all.
        }
      }
      if (json !== undefined && !isBlock(res.status, json)) return { status: res.status, json };
      blockedStatus = res.status;
      const reason = json !== undefined ? blockReason(json) : body.startsWith('<') ? 'a web page — Cloudflare' : null;
      refusals.push(`${getter.label}: ${res.status}${reason ? ` (${reason})` : ''}`);
    } catch (err) {
      if (signal?.aborted) throw err;
      refusals.push(`${getter.label}: ${(err as Error).message}`);
    }
  }
  throw new KickVodError(
    blockedStatus !== null
      ? `Kick's bot protection turned every client away (${refusals.join('; ')}).`
      : `Kick did not answer (${refusals.join('; ') || 'no client available'}).`,
    blockedStatus,
    blockedStatus !== null,
  );
}

/** A refusal by Kick's protection, not an answer about the VOD. */
export function isBlock(status: number, json: unknown): boolean {
  const o = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  if (status === 401 || status === 403 || status === 429) return true;
  return Boolean(o && typeof o.error === 'string' && 'reference' in o && /block|security|denied|forbidden/i.test(o.error));
}

function blockReason(json: unknown): string | null {
  const o = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  const text = typeof o?.error === 'string' ? o.error : typeof o?.message === 'string' ? o.message : null;
  return text ? `"${text.replace(/\s+/g, ' ').slice(0, 80)}"` : null;
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);

/**
 * Every value in a JSON tree with its key, depth-first. Kick's answers have
 * changed shape more than once; reading them by what the values are (an
 * .m3u8 address, a numeric creator id) survives the next reshuffle better
 * than one fixed path.
 */
function* walk(v: unknown, key = '', depth = 0): Generator<[string, unknown]> {
  if (depth > 6) return;
  if (Array.isArray(v)) {
    for (const item of v) yield* walk(item, key, depth + 1);
  } else if (v && typeof v === 'object') {
    for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
      yield [k, child];
      yield* walk(child, k, depth + 1);
    }
  }
}

const PLAYLIST_KEYS = ['vod', 'source', 'playback_url', 'hls', 'url', 'src'];

/** The HLS address in an answer: under a key that names it, else any .m3u8 URL. */
export function findPlaylistUrl(json: unknown): string | null {
  const found: Array<[string, string]> = [];
  for (const [k, v] of walk(json)) {
    if (typeof v === 'string' && /^https?:\/\/\S+\.m3u8(?:[?#]\S*)?$/i.test(v)) found.push([k, v]);
  }
  found.sort((a, b) => (PLAYLIST_KEYS.indexOf(a[0]) + 1 || 99) - (PLAYLIST_KEYS.indexOf(b[0]) + 1 || 99));
  return found[0]?.[1] ?? null;
}

/** A numeric id under the first of these keys found anywhere in the answer. */
function findId(json: unknown, keys: string[]): string | null {
  for (const wanted of keys) {
    for (const [k, v] of walk(json)) {
      if (k === wanted && (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)))) return String(v);
    }
  }
  return null;
}

/**
 * What an answer looked like, for the error message when nothing usable was
 * in it: its keys two levels deep, with no values (addresses carry tokens).
 */
export function describeShape(json: unknown): string {
  const keys = (v: unknown, depth: number): string => {
    if (Array.isArray(v)) return `[${v.length ? keys(v[0], depth) : ''}]`;
    const o = obj(v);
    if (!o) return typeof v;
    if (depth >= 2) return '{…}';
    return `{${Object.entries(o)
      .slice(0, 12)
      .map(([k, child]) => `${k}:${keys(child, depth + 1)}`)
      .join(', ')}}`;
  };
  return keys(json, 0).slice(0, 400);
}

/** The playback answer: the HLS URL and whose VOD it is — or Kick's reason for refusing. */
export function readPlayback(json: unknown): { playlistUrl: string | null; creatorId: string | null; live: boolean } {
  const root = obj(json) ?? {};
  const err = obj(root.data);
  if (err && (err.type || err.details) && !findPlaylistUrl(json)) {
    const reason = [str(err.type), str(err.details)].filter(Boolean).join(': ');
    throw new KickVodError(/sub/i.test(reason) ? `This VOD is for channel subscribers only (${reason}).` : `Kick refused this VOD: ${reason}.`);
  }
  return {
    playlistUrl: findPlaylistUrl(json),
    creatorId: str(obj(root.video_session)?.creator_id) ?? findId(json, ['creator_id', 'creatorId', 'channel_id', 'channelId']),
    live: Boolean(root.live),
  };
}

function thumbnailOf(v: unknown): string | null {
  const t = obj(v);
  const srcSet = str(t?.srcSet) ?? str(t?.srcset) ?? str(t?.src) ?? str(t?.url) ?? str(v);
  return srcSet?.split(',').map((s) => s.trim().split(/\s+/)[0]).filter((u) => /^https?:\/\//.test(u)).pop() ?? null;
}

/** Seconds, from a value that may be seconds or (Kick's older API) milliseconds. */
function seconds(v: unknown): number | null {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 360_000 ? n / 1000 : n;
}

/** "2026-10-11 18:00:00" (UTC, no zone — Kick's older API) or ISO. */
function unixTime(v: unknown): number | null {
  const s = str(v);
  if (!s) return null;
  const iso = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.round(ms / 1000) : null;
}

/** The VOD's entry in the channel's video list (web API), as yt-dlp-shaped metadata. */
export function readVideoEntry(
  json: unknown,
  id: string,
  ref: VodRef,
  creatorId: string,
  /** kick.com's older channel list gives lengths in milliseconds; the web API in seconds. */
  durationUnit: 's' | 'ms' = 's',
): Record<string, unknown> {
  const list = obj(json)?.data ?? json;
  const entry = Array.isArray(list) ? (list.map(obj).find((v) => v && (str(v.id) === id || str(v.uuid) === id || str(obj(v.video)?.uuid) === id)) ?? null) : null;
  const channel = obj(entry?.channel);
  const category = obj(entry?.category);
  const categories = Array.isArray(entry?.categories)
    ? (entry.categories as unknown[]).map((c) => str(obj(c)?.name)).filter((c): c is string => Boolean(c))
    : category && str(category.name)
      ? [str(category.name)!]
      : [];
  return {
    id,
    title: str(entry?.title) ?? str(entry?.session_title) ?? null,
    duration: durationUnit === 'ms' ? (Number(entry?.duration) > 0 ? Number(entry?.duration) / 1000 : null) : seconds(entry?.duration),
    channel: str(channel?.slug) ?? ref.channel,
    uploader: str(channel?.username) ?? ref.channel,
    channel_id: creatorId,
    timestamp: unixTime(entry?.start_time) ?? unixTime(entry?.created_at),
    categories,
    thumbnail: thumbnailOf(entry?.thumbnail),
    webpage_url: ref.url,
    is_live: entry?.is_live === true,
    playlist: entry ? findPlaylistUrl(entry) : null,
    found: Boolean(entry),
  };
}

export async function resolveKickVod(
  ref: VodRef,
  options: { getters?: HttpGetter[]; baseUrl?: string; siteUrl?: string; signal?: AbortSignal; withMeta?: boolean } = {},
): Promise<KickVodSource> {
  // CLIPFORGE_KICK_API_BASE / _SITE_BASE point the importer at a stand-in Kick (tests).
  const base = (options.baseUrl ?? process.env.CLIPFORGE_KICK_API_BASE ?? 'https://web.kick.com').replace(/\/$/, '');
  const site = (options.siteUrl ?? process.env.CLIPFORGE_KICK_SITE_BASE ?? 'https://kick.com').replace(/\/$/, '');
  const getters = options.getters ?? defaultKickGetters();
  const own = !options.getters;
  const tried: string[] = [];
  try {
    // 1. The player's own playback call.
    let playlistUrl: string | null = null;
    let creatorId: string | null = null;
    let refusal: KickVodError | null = null;
    let blocked = false;
    try {
      const playback = await request(
        getters,
        `${base}/api/v1/stream/${encodeURIComponent(ref.id)}/playback`,
        { method: 'POST', body: PLAYBACK_BODY, headers: { 'Content-Type': 'application/json' } },
        options.signal,
      );
      const read = readPlayback(playback.json);
      playlistUrl = read.playlistUrl;
      creatorId = read.creatorId;
      if (!playlistUrl) tried.push(`playback answered ${playback.status} with ${describeShape(playback.json)}`);
    } catch (err) {
      if (options.signal?.aborted) throw err;
      if (err instanceof KickVodError && /subscribers only|refused this VOD/.test(err.message)) refusal = err;
      if (err instanceof KickVodError && err.blocked) blocked = true;
      tried.push(`playback: ${(err as Error).message}`);
    }

    // 2. The channel's video list on kick.com, which carries each VOD's
    //    address too — the way people found them while yt-dlp was broken.
    let siteMeta: Record<string, unknown> | null = null;
    const readSiteList = async () => {
      if (!ref.channel) return;
      try {
        const list = await request(getters, `${site}/api/v2/channels/${encodeURIComponent(ref.channel)}/videos`, undefined, options.signal);
        const entry = readVideoEntry(list.json, ref.id, ref, creatorId ?? '', 'ms');
        if (entry.found) {
          siteMeta = entry;
          playlistUrl ??= str(entry.playlist);
          const listed = Array.isArray(obj(list.json)?.data ?? list.json)
            ? ((obj(list.json)?.data ?? list.json) as unknown[]).map(obj).find((v) => v && (str(v.id) === ref.id || str(v.uuid) === ref.id || str(obj(v.video)?.uuid) === ref.id))
            : null;
          creatorId ??= findId(listed, ['channel_id', 'creator_id']);
        } else {
          tried.push(`the channel's video list (${describeShape(list.json)}) does not list this VOD`);
        }
      } catch (err) {
        if (options.signal?.aborted) throw err;
        if (err instanceof KickVodError && err.blocked) blocked = true;
        tried.push(`channel videos: ${(err as Error).message}`);
      }
    };
    if (!playlistUrl || !creatorId) await readSiteList();

    if (!playlistUrl) {
      if (refusal) throw refusal;
      throw new KickVodError(`Kick gave no playback address for this VOD. ${tried.join('; ')}.`, blocked ? 403 : null, blocked);
    }

    // The channel id (chat is keyed by it), from the channel itself if still missing.
    if (!creatorId && ref.channel) {
      const channel = await request(getters, `${site}/api/v2/channels/${encodeURIComponent(ref.channel)}`, undefined, options.signal).catch(() => null);
      creatorId = channel ? (str(obj(channel.json)?.id) ?? null) : null;
    }

    // Metadata, best-effort: the web API's list first, kick.com's as a fallback.
    // Without either the title is generic and the length comes from the playlist.
    let meta: Record<string, unknown> | null = null;
    if (options.withMeta !== false) {
      if (creatorId) {
        const videos = await request(getters, `${base}/api/v1/channels/${encodeURIComponent(creatorId)}/videos`, undefined, options.signal).catch(() => null);
        const entry = videos ? readVideoEntry(videos.json, ref.id, ref, creatorId) : null;
        if (entry?.found) meta = entry;
      }
      if (!meta && !siteMeta) await readSiteList();
    }
    // (Assigned inside readSiteList, which TypeScript cannot see through.)
    const fromSite = siteMeta as Record<string, unknown> | null;
    meta ??= fromSite ? { ...fromSite, channel_id: creatorId } : { id: ref.id, channel: ref.channel, channel_id: creatorId, webpage_url: ref.url };
    return { playlistUrl, creatorId: creatorId ?? '', meta };
  } finally {
    if (own) for (const g of getters) g.close?.();
  }
}
