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
  constructor(message: string, readonly status: number | null = null) {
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
 * impersonating one when Cloudflare turns the first away. A JSON answer —
 * even a 404 carrying Kick's error object — ends the chain.
 */
async function request(
  getters: HttpGetter[],
  url: string,
  init: HttpRequestInit | undefined,
  signal?: AbortSignal,
): Promise<{ status: number; json: unknown }> {
  let last: { status: number; detail: string } | null = null;
  for (const getter of getters) {
    try {
      const res = await getter.get(url, signal, init);
      const body = res.body.trim();
      if (body.startsWith('{') || body.startsWith('[')) {
        try {
          return { status: res.status, json: JSON.parse(body) };
        } catch {
          // Fall through to the next client.
        }
      }
      last = { status: res.status, detail: `${getter.label} got ${res.status}${body.startsWith('<') ? ' (a web page — Cloudflare)' : ''}` };
    } catch (err) {
      if (signal?.aborted) throw err;
      last = { status: 0, detail: `${getter.label}: ${(err as Error).message}` };
    }
  }
  throw new KickVodError(`Kick did not answer (${last?.detail ?? 'no client available'}).`, last?.status ?? null);
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);

/** The playback answer: the HLS URL and whose VOD it is — or Kick's reason for refusing. */
export function readPlayback(json: unknown): { playlistUrl: string | null; creatorId: string; live: boolean } {
  const root = obj(json) ?? {};
  const err = obj(root.data);
  if (err && (err.type || err.details)) {
    const reason = [str(err.type), str(err.details)].filter(Boolean).join(': ');
    throw new KickVodError(/sub/i.test(reason) ? `This VOD is for channel subscribers only (${reason}).` : `Kick refused this VOD: ${reason}.`);
  }
  const creatorId = str(obj(root.video_session)?.creator_id);
  if (!creatorId) throw new KickVodError('Kick answered without saying whose VOD this is — the link may be wrong or the VOD deleted.');
  const playback = obj(root.playback_url);
  const playlistUrl = str(playback?.vod) ?? str(root.playback_url) ?? null;
  return { playlistUrl: playlistUrl && /^https?:\/\//.test(playlistUrl) ? playlistUrl : null, creatorId, live: Boolean(root.live) };
}

/** The VOD's entry in the channel's video list, as yt-dlp-shaped metadata. */
export function readVideoEntry(json: unknown, id: string, ref: VodRef, creatorId: string): Record<string, unknown> {
  const list = obj(json)?.data;
  const entry = Array.isArray(list) ? (list.map(obj).find((v) => v && str(v.id) === id) ?? null) : null;
  const channel = obj(entry?.channel);
  const category = obj(entry?.category);
  const started = str(entry?.start_time);
  const startedMs = started ? Date.parse(started) : NaN;
  const srcSet = str(obj(entry?.thumbnail)?.srcSet) ?? str(obj(entry?.thumbnail)?.src) ?? str(entry?.thumbnail);
  const thumbnail = srcSet?.split(',').map((s) => s.trim().split(/\s+/)[0]).filter((u) => /^https?:\/\//.test(u)).pop() ?? null;
  const duration = Number(entry?.duration);
  return {
    id,
    title: str(entry?.title) ?? str(entry?.session_title) ?? null,
    // Seconds, as yt-dlp reads it. A value in milliseconds would be a 100-hour VOD.
    duration: Number.isFinite(duration) && duration > 0 ? (duration > 360_000 ? duration / 1000 : duration) : null,
    channel: str(channel?.slug) ?? ref.channel,
    uploader: str(channel?.username) ?? ref.channel,
    channel_id: creatorId,
    timestamp: Number.isFinite(startedMs) ? Math.round(startedMs / 1000) : null,
    categories: category && str(category.name) ? [str(category.name)] : [],
    thumbnail,
    webpage_url: ref.url,
    is_live: entry?.is_live === true,
    found: Boolean(entry),
  };
}

export async function resolveKickVod(
  ref: VodRef,
  options: { getters?: HttpGetter[]; baseUrl?: string; signal?: AbortSignal; withMeta?: boolean } = {},
): Promise<KickVodSource> {
  // CLIPFORGE_KICK_API_BASE points the whole importer at a stand-in Kick (tests).
  const base = (options.baseUrl ?? process.env.CLIPFORGE_KICK_API_BASE ?? 'https://web.kick.com').replace(/\/$/, '');
  const getters = options.getters ?? defaultKickGetters();
  const own = !options.getters;
  try {
    const playback = await request(
      getters,
      `${base}/api/v1/stream/${encodeURIComponent(ref.id)}/playback`,
      { method: 'POST', body: PLAYBACK_BODY, headers: { 'Content-Type': 'application/json' } },
      options.signal,
    );
    if (playback.status === 404 && !obj(obj(playback.json)?.data)) {
      throw new KickVodError('Kick has no VOD with that id — it may have been deleted or made private.', 404);
    }
    const { playlistUrl, creatorId } = readPlayback(playback.json);
    if (!playlistUrl) throw new KickVodError('Kick did not give a playback address for this VOD (it may be subscriber-only or still processing).');

    let meta: Record<string, unknown> = { id: ref.id, channel: ref.channel, channel_id: creatorId, webpage_url: ref.url };
    if (options.withMeta !== false) {
      // Best-effort: without it the title is generic and the length comes from the playlist.
      const videos = await request(getters, `${base}/api/v1/channels/${encodeURIComponent(creatorId)}/videos`, undefined, options.signal).catch(() => null);
      if (videos) meta = readVideoEntry(videos.json, ref.id, ref, creatorId);
    }
    return { playlistUrl, creatorId, meta };
  } finally {
    if (own) for (const g of getters) g.close?.();
  }
}
