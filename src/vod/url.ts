/**
 * Recognising a live-stream VOD link.
 *
 * A VOD is not just a long video: it comes with a chat replay and, on Twitch,
 * chapters saying which game was on when. Those are what make the stream
 * algorithm work, so a VOD link is told apart from every other link up front
 * and takes its own route through the import.
 *
 * Only the two platforms the stream algorithm can read chat from are here.
 * A Twitch *clip* or a channel page is not a VOD and falls through to the
 * ordinary importer.
 */
export type VodPlatform = 'twitch' | 'kick';

export interface VodRef {
  platform: VodPlatform;
  /** Twitch: the numeric video id. Kick: the video UUID. */
  id: string;
  /** Channel slug, when the link carries one. */
  channel: string | null;
  /** The canonical link yt-dlp is given. */
  url: string;
  /** Where the link asked playback to start (?t=1h2m3s), in seconds. */
  startAtSec: number | null;
}

const TWITCH_HOSTS = new Set(['twitch.tv', 'www.twitch.tv', 'm.twitch.tv', 'go.twitch.tv']);
const KICK_HOSTS = new Set(['kick.com', 'www.kick.com']);
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

/** `1h2m3s`, `62m`, `3723s` or `3723` → seconds. */
export function parseOffset(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(trimmed);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

export function parseVodUrl(raw: string): VodRef | null {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  const parts = parsed.pathname.split('/').filter(Boolean);
  const startAtSec = parseOffset(parsed.searchParams.get('t'));

  if (TWITCH_HOSTS.has(host)) {
    // twitch.tv/videos/123, twitch.tv/<channel>/video/123, twitch.tv/<channel>/v/123
    let id: string | undefined;
    let channel: string | null = null;
    if (parts[0] === 'videos' && parts[1]) id = parts[1];
    else if (parts.length >= 3 && (parts[1] === 'video' || parts[1] === 'v')) {
      channel = parts[0].toLowerCase();
      id = parts[2];
    }
    // The old "v123456" form some share links still carry.
    if (id) id = id.replace(/^v/, '');
    if (!id || !/^\d{5,}$/.test(id)) return null;
    return { platform: 'twitch', id, channel, url: `https://www.twitch.tv/videos/${id}`, startAtSec };
  }

  if (KICK_HOSTS.has(host)) {
    // kick.com/<channel>/videos/<uuid>, kick.com/video/<uuid>
    let id: string | undefined;
    let channel: string | null = null;
    if (parts[0] === 'video' && parts[1]) id = parts[1];
    else if (parts.length >= 3 && parts[1] === 'videos') {
      channel = parts[0].toLowerCase();
      id = parts[2];
    }
    if (!id || !UUID.test(id)) return null;
    id = id.toLowerCase();
    // yt-dlp's Kick extractor only matches the /<channel>/videos/ form; the
    // channel part is not checked, so any slug does when the link lacked one.
    const url = `https://kick.com/${channel ?? 'video'}/videos/${id}`;
    return { platform: 'kick', id, channel, url, startAtSec };
  }

  return null;
}

export const isVodUrl = (raw: string): boolean => parseVodUrl(raw) !== null;

export const VOD_PLATFORM_LABELS: Record<VodPlatform, string> = { twitch: 'Twitch', kick: 'Kick' };
