/**
 * A VOD's metadata: length, title, when it was live, and — on Twitch — the
 * chapters saying which game or category was on when.
 */
import { fetchRemoteMetadata } from '@/video/ytdlp';
import type { VodRef } from './url';
import type { VodChapter, VodInfo } from './types';

export async function probeVod(ref: VodRef, options: { signal?: AbortSignal } = {}): Promise<VodInfo> {
  const raw = await fetchRemoteMetadata(ref.url, options);
  return vodInfoFromMetadata(ref, raw);
}

/** Pure, so it can be tested against saved yt-dlp output. */
export function vodInfoFromMetadata(ref: VodRef, raw: Record<string, unknown>): VodInfo {
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const durationSec = Math.max(0, num(raw.duration) ?? 0);

  const chapters: VodChapter[] = Array.isArray(raw.chapters)
    ? (raw.chapters as Array<Record<string, unknown>>)
        .map((c) => ({
          start: Math.max(0, num(c.start_time) ?? 0),
          end: Math.min(durationSec || Infinity, num(c.end_time) ?? durationSec),
          title: str(c.title) ?? 'Untitled',
        }))
        .filter((c) => c.end > c.start)
        .sort((a, b) => a.start - b.start)
    : [];

  const ts = num(raw.release_timestamp) ?? num(raw.timestamp);
  return {
    platform: ref.platform,
    id: ref.id,
    url: str(raw.webpage_url) ?? ref.url,
    title: str(raw.title) ?? `${ref.platform === 'twitch' ? 'Twitch' : 'Kick'} VOD`,
    channel: str(raw.channel) ?? str(raw.uploader) ?? ref.channel,
    // Twitch: uploader_id is the login; Kick: channel is the slug.
    channelSlug: (ref.platform === 'twitch' ? str(raw.uploader_id) : str(raw.channel)) ?? ref.channel,
    channelId: str(raw.channel_id) ?? (num(raw.channel_id) !== null ? String(num(raw.channel_id)) : null),
    durationSec,
    startedAt: ts !== null ? new Date(ts * 1000).toISOString() : null,
    thumbnailUrl: str(raw.thumbnail),
    chapters,
    categories: Array.isArray(raw.categories) ? (raw.categories as unknown[]).map(str).filter((c): c is string => Boolean(c)) : [],
  };
}

/** The chapter a time falls in. */
export function chapterAt(chapters: VodChapter[], t: number): VodChapter | null {
  return chapters.find((c) => t >= c.start && t < c.end) ?? null;
}

/**
 * Categories that are a person talking rather than a game on screen. They
 * change how the stream is read: chat weighs more and the picture nothing,
 * and clips frame like a podcast rather than split a facecam from a game.
 */
const TALK_CATEGORY = /just chatting|irl|talk|podcast|music|asmr|art\b|makers|watch party|react|special events|pools|travel|cooking|fitness|conversando|charla/i;

export function isTalkCategory(title: string): boolean {
  return TALK_CATEGORY.test(title);
}
