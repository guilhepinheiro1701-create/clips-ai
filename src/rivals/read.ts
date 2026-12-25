/**
 * Reading somebody else's channel, only from what each platform gives out:
 *
 * - YouTube: the Data API with the owner's own login. About 3 of the day's
 *   10,000 quota units per channel read; a subject search costs 100.
 * - Instagram: Business Discovery (Graph API) with the owner's login. Only
 *   Business and Creator accounts answer; views come for Reels only.
 * - TikTok: its API tells nothing about others, so the public profile page is
 *   read with yt-dlp. TikTok may refuse; then the last numbers stay.
 *   Followers are not on that list.
 * - Facebook: apps need a reviewed permission (Page Public Content Access).
 */
import 'server-only';
import { PlatformError, request } from '@/social/http';
import type { Tokens } from '@/social/types';
import { count } from '@/social/insights/types';
import { isoSeconds } from '@/social/insights/youtube';
import { graph } from '@/social/insights/meta';
import { fetchRemoteMetadata } from '@/video/ytdlp';
import type { RivalPlatform, RivalVideoRow } from '@/lib/rivals/types';

export const VIDEOS = 50;
const DATA = 'https://www.googleapis.com/youtube/v3';

export interface Channel {
  externalId: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
  followers: number | null;
  totalViews: number | null;
  videoCount: number | null;
}
export type FoundVideo = Omit<RivalVideoRow, 'reads'>;
export interface Read { channel: Channel; videos: FoundVideo[] }

export const profileUrl = (platform: string, handle: string, externalId: string) =>
  platform === 'youtube' ? (handle.startsWith('UC') ? `https://www.youtube.com/channel/${externalId}` : `https://www.youtube.com/@${handle}`) : platform === 'tiktok' ? `https://www.tiktok.com/@${handle}` : `https://www.instagram.com/${handle}/`;

/** A profile link, or "@name" with the network chosen. Null when it is neither. */
export function parseProfile(text: string, platform?: RivalPlatform): { platform: RivalPlatform; handle: string } | null {
  const s = text.trim();
  if (/^(https?:\/\/|www\.|m\.|[\w-]+\.(com|be)\/)/i.test(s)) {
    let u: URL;
    try { u = new URL(/^https?:/i.test(s) ? s : `https://${s}`); } catch { return null; }
    const host = u.hostname.replace(/^(www|m|vm)\./, '');
    const parts = u.pathname.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
    if (host === 'youtube.com') {
      if (parts[0]?.startsWith('@')) return { platform: 'youtube', handle: parts[0].slice(1) };
      if (parts[0] === 'channel' && /^UC[\w-]{22}$/.test(parts[1] ?? '')) return { platform: 'youtube', handle: parts[1]! };
      if ((parts[0] === 'c' || parts[0] === 'user') && parts[1]) return { platform: 'youtube', handle: parts[1] };
      return null;
    }
    if (host === 'tiktok.com') return parts[0]?.startsWith('@') && /^[\w.]{2,24}$/.test(parts[0].slice(1)) ? { platform: 'tiktok', handle: parts[0].slice(1) } : null;
    if (host === 'instagram.com') return parts[0] && !['p', 'reel', 'reels', 'explore', 'stories', 'tv'].includes(parts[0]) && /^[\w.]{1,30}$/.test(parts[0]) ? { platform: 'instagram', handle: parts[0] } : null;
    return null;
  }
  const handle = s.replace(/^@/, '');
  if (!platform || !(platform === 'youtube' ? /^[\p{L}\p{N}_.·-]{2,40}$/u : /^[\w.]{1,30}$/).test(handle)) return null;
  return { platform, handle };
}

/** Hashtags in a text, and the tags a YouTube video carries that its viewers see. */
export const tagsIn = (text: string) => [...new Set((text.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.slice(1).toLowerCase()))].slice(0, 30);

// --- YouTube ----------------------------------------------------------------------

type Thumbs = Record<string, { url?: string } | undefined>;
interface YtChannel { id: string; snippet?: { title?: string; customUrl?: string; thumbnails?: Thumbs }; statistics?: { viewCount?: string; subscriberCount?: string; hiddenSubscriberCount?: boolean; videoCount?: string } }
export interface YtVideo { id: string; snippet?: { title?: string; description?: string; publishedAt?: string; channelId?: string; channelTitle?: string; thumbnails?: Thumbs; tags?: string[] }; contentDetails?: { duration?: string }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }

export const yt = async <T>(tokens: Tokens, path: string, params: Record<string, string | number>): Promise<T> =>
  (await request<T>(`${DATA}/${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`, { headers: { authorization: `Bearer ${tokens.accessToken}` } })).data;

export const ytThumb = (t?: Thumbs) => t?.high?.url ?? t?.medium?.url ?? t?.default?.url ?? null;
export const ytChannels = async (tokens: Tokens, by: { id: string } | { forHandle: string } | { forUsername: string }) =>
  (await yt<{ items?: YtChannel[] }>(tokens, 'channels', { part: 'snippet,statistics', maxResults: 50, ...by })).items ?? [];
export const ytVideos = async (tokens: Tokens, ids: string[]) =>
  ids.length ? (await yt<{ items?: YtVideo[] }>(tokens, 'videos', { part: 'snippet,contentDetails,statistics', id: ids.slice(0, 50).join(',') })).items ?? [] : [];
export const subscribers = (c?: YtChannel) => (c?.statistics?.hiddenSubscriberCount ? null : count(c?.statistics?.subscriberCount));

async function readYoutube(tokens: Tokens, handle: string): Promise<Read> {
  const [found] = /^UC[\w-]{22}$/.test(handle) ? await ytChannels(tokens, { id: handle }) : await ytChannels(tokens, { forHandle: handle });
  const c = found ?? (await ytChannels(tokens, { forUsername: handle }))[0];
  if (!c) throw new Error('O YouTube não achou esse canal. Cole o link da página dele.');
  let ids: string[] = [];
  try {
    // The uploads playlist of channel UCxxxx is UUxxxx.
    const list = await yt<{ items?: Array<{ contentDetails?: { videoId?: string } }> }>(tokens, 'playlistItems', { part: 'contentDetails', maxResults: VIDEOS, playlistId: `UU${c.id.slice(2)}` });
    ids = (list.items ?? []).flatMap((i) => i.contentDetails?.videoId ?? []);
  } catch (err) {
    // A channel without videos has no such playlist.
    if (!(err instanceof PlatformError) || err.status !== 404) throw err;
  }
  return {
    channel: { externalId: c.id, handle: c.snippet?.customUrl?.replace(/^@/, '') || c.id, name: c.snippet?.title ?? handle, avatarUrl: ytThumb(c.snippet?.thumbnails), followers: subscribers(c), totalViews: count(c.statistics?.viewCount), videoCount: count(c.statistics?.videoCount) },
    videos: (await ytVideos(tokens, ids)).map((v) => ({
      videoId: v.id, url: `https://www.youtube.com/${(isoSeconds(v.contentDetails?.duration) ?? 999) <= 180 ? 'shorts/' : 'watch?v='}${v.id}`, title: v.snippet?.title ?? '', tags: tagsIn(`${v.snippet?.title ?? ''} ${v.snippet?.description ?? ''}`), thumbnailUrl: ytThumb(v.snippet?.thumbnails),
      publishedAt: v.snippet?.publishedAt ?? null, durationSec: isoSeconds(v.contentDetails?.duration), views: count(v.statistics?.viewCount), likes: count(v.statistics?.likeCount), comments: count(v.statistics?.commentCount), shares: null,
    })),
  };
}

// --- Instagram --------------------------------------------------------------------

interface IgMedia { id: string; caption?: string; timestamp?: string; permalink?: string; media_type?: string; thumbnail_url?: string; like_count?: number; comments_count?: number; view_count?: number }
interface IgUser { username: string; name?: string; profile_picture_url?: string; followers_count?: number; media_count?: number; media?: { data?: IgMedia[] } }
const IG_MEDIA = 'id,caption,timestamp,permalink,media_type,like_count,comments_count';

async function readInstagram(tokens: Tokens, me: string, handle: string): Promise<Read> {
  // The name goes inside the field list, so nothing but a username may pass.
  if (!/^[\w.]{1,30}$/.test(handle)) throw new Error('Esse nome de usuário não é válido no Instagram.');
  const ask = async (media: string) => (await graph<{ business_discovery?: IgUser }>(tokens, me, { fields: `business_discovery.username(${handle}){username,name,profile_picture_url,followers_count,media_count,media.limit(${VIDEOS}){${media}}}` })).business_discovery;
  let u: IgUser | undefined;
  try {
    u = await ask(`${IG_MEDIA},view_count,thumbnail_url`);
  } catch (err) {
    if (!(err instanceof PlatformError) || err.authFailed || err.status !== 400) throw err;
    if (/cannot find user|invalid user|not found/i.test(err.message)) throw new Error('O Instagram só mostra contas Comercial ou Criador, e não achou essa. Confira o nome.');
    if (/#10\)|does not have permission/i.test(err.message)) throw new Error('O app da Meta ainda não pode ver outras contas. Falta a permissão instagram_manage_insights: em Ajustes, Redes sociais, Instagram, siga o Liberar métricas.');
    // Meta retires fields without notice: the numbers matter more than the picture.
    u = await ask(IG_MEDIA);
  }
  if (!u) throw new Error('O Instagram não devolveu essa conta.');
  return {
    channel: { externalId: u.username.toLowerCase(), handle: u.username, name: u.name || u.username, avatarUrl: u.profile_picture_url ?? null, followers: count(u.followers_count), totalViews: null, videoCount: count(u.media_count) },
    videos: (u.media?.data ?? []).filter((m) => m.media_type === 'VIDEO').map((m) => ({
      videoId: m.id, url: m.permalink ?? profileUrl('instagram', handle, ''), title: (m.caption ?? '').split('\n')[0]!.slice(0, 200), tags: tagsIn(m.caption ?? ''), thumbnailUrl: m.thumbnail_url ?? null,
      publishedAt: m.timestamp ? new Date(m.timestamp).toISOString() : null, durationSec: null, views: count(m.view_count), likes: count(m.like_count), comments: count(m.comments_count), shares: null,
    })),
  };
}

// --- TikTok -----------------------------------------------------------------------

/** One entry of yt-dlp's profile list. */
export function tiktokVideo(e: Record<string, unknown>, handle: string): FoundVideo {
  const caption = String(e.description ?? e.title ?? '');
  const pictures = Array.isArray(e.thumbnails) ? (e.thumbnails as Array<{ id?: string; url?: string }>) : [];
  const at = count(e.timestamp);
  return {
    videoId: String(e.id), url: `https://www.tiktok.com/@${handle}/video/${e.id}`, title: caption.split('\n')[0]!.slice(0, 200), tags: tagsIn(caption),
    thumbnailUrl: (pictures.find((p) => p.id === 'cover') ?? pictures.find((p) => p.id !== 'dynamicCover') ?? pictures[0])?.url ?? null,
    publishedAt: at ? new Date(at * 1000).toISOString() : null, durationSec: count(e.duration), views: count(e.view_count), likes: count(e.like_count), comments: count(e.comment_count), shares: count(e.repost_count),
  };
}

async function readTiktok(handle: string): Promise<Read> {
  if (!/^[\w.]{2,24}$/.test(handle)) throw new Error('Esse nome de usuário não é válido no TikTok.');
  let r: Record<string, unknown>;
  try {
    r = await fetchRemoteMetadata(`https://www.tiktok.com/@${handle}`, { args: ['--yes-playlist', '--flat-playlist', '--playlist-end', String(VIDEOS)] });
  } catch (err) {
    throw new Error(`O TikTok não mostrou esse perfil agora. Motivo: ${(err as Error).message.replace(/^The download failed: /, '')}`);
  }
  const entries = (Array.isArray(r.entries) ? r.entries : []) as Array<Record<string, unknown>>;
  if (!entries.length) throw new Error('O TikTok não mostrou vídeos nesse perfil. Ele pode estar privado, vazio ou com outro nome.');
  return {
    channel: { externalId: handle.toLowerCase(), handle, name: String(entries[0]!.channel ?? handle), avatarUrl: null, followers: null, totalViews: null, videoCount: null },
    videos: entries.filter((e) => e.id).map((e) => tiktokVideo(e, handle)),
  };
}

export interface Login { tokens: Tokens; externalId: string }
export function readRival(platform: RivalPlatform, key: string, login: Login | null): Promise<Read> {
  if (platform === 'tiktok') return readTiktok(key);
  if (!login) throw new Error(platform === 'youtube' ? 'Conecte a sua conta do YouTube em Ajustes.' : 'Conecte a sua conta do Instagram em Ajustes.');
  return platform === 'youtube' ? readYoutube(login.tokens, key) : readInstagram(login.tokens, login.externalId, key);
}

const PICTURE_HOSTS = /(^|\.)(cdninstagram\.com|fbcdn\.net|tiktokcdn(-\w+)?\.com|ttwstatic\.com|ytimg\.com|ggpht\.com)$/;
const PICTURE_MOST = 5 * 1024 * 1024;
/** A picture from a platform's own servers, or null: they expire, and no other address is ever fetched. */
export async function fetchPicture(url: string | null): Promise<{ body: Buffer; type: string } | null> {
  const at = url && URL.canParse(url) ? new URL(url) : null;
  if (!at || at.protocol !== 'https:' || !PICTURE_HOSTS.test(at.hostname)) return null;
  try {
    const res = await fetch(at, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    const type = res.headers.get('content-type')?.split(';')[0] ?? '';
    if (!res.ok || !/^image\/(jpeg|png|webp|avif|heic|gif)$/.test(type) || Number(res.headers.get('content-length') ?? 0) > PICTURE_MOST) return null;
    const body = Buffer.from(await res.arrayBuffer());
    return body.length > PICTURE_MOST ? null : { body, type };
  } catch {
    return null;
  }
}
