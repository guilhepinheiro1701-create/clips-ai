/**
 * The owner's own account liking the videos it just posted.
 *
 * Only where the official API has a like: YouTube (videos.rate), Instagram
 * (/{ig-user}/likes) and a Facebook Page (/{object}/likes). TikTok gives apps
 * none, and driving its site or app instead is what gets accounts banned.
 *
 * One like by the account that posted, and one by a single extra account of the
 * owner's (./fans.ts), each only after the owner switched it on for that network: YouTube's developer policies want the user's specific
 * consent before an app likes anything for them.
 */
import 'server-only';
import { prisma } from '@/lib/db';
import { request } from './http';
import type { Platform, Tokens } from './types';

/** The permission each network asks for. A network that is not here has no like. */
export const LIKE_SCOPES: Partial<Record<Platform, string>> = {
  youtube: 'https://www.googleapis.com/auth/youtube.force-ssl',
  instagram: 'instagram_manage_engagement',
  facebook: 'pages_manage_engagement',
};
export const LIKE_PLATFORMS = Object.keys(LIKE_SCOPES) as Platform[];

/** A network can say "published" before the video opens for others: nobody likes it sooner than this. */
export const LIKE_AFTER_MS = 2 * 60_000;

const PREFIX = 'selflike:';
/** Per network, when it was switched on: older posts are left alone. */
export type LikeSettings = Partial<Record<Platform, string>>;

const read = (raw: string | undefined): LikeSettings => {
  try {
    return raw ? (JSON.parse(raw) as LikeSettings) : {};
  } catch {
    return {};
  }
};
export const likeSettings = async (userId: string) => read((await prisma.appSetting.findUnique({ where: { key: PREFIX + userId } }))?.value);
export const everyLikeSetting = async () =>
  (await prisma.appSetting.findMany({ where: { key: { startsWith: PREFIX } } })).map((r) => ({ userId: r.key.slice(PREFIX.length), on: read(r.value) }));

export async function setLike(userId: string, p: Platform, on: boolean): Promise<void> {
  const next = await likeSettings(userId);
  if (on) next[p] ??= new Date().toISOString();
  else delete next[p];
  const value = JSON.stringify(next);
  await prisma.appSetting.upsert({ where: { key: PREFIX + userId }, create: { key: PREFIX + userId, value }, update: { value } });
}

/**
 * The Page post a Reel lives in ("page_post"), read with the login that posted
 * it. Meta's reference has no creating on a video's own likes, only on the post.
 */
export async function facebookPost(videoId: string, pageId: string, tokens: Tokens): Promise<string> {
  const q = new URLSearchParams({ fields: 'post_id', access_token: tokens.accessToken });
  const { data } = await request<{ post_id?: string }>(`https://graph.facebook.com/v25.0/${videoId}?${q}`);
  const id = data.post_id || videoId;
  return id.includes('_') ? id : `${pageId}_${id}`;
}

/** Like one of the account's own videos (on Facebook, its Page post). Liking it again changes nothing. */
export async function like(p: Platform, tokens: Tokens, videoId: string, accountExternalId: string): Promise<void> {
  if (p === 'youtube') {
    const q = new URLSearchParams({ id: videoId, rating: 'like' });
    const headers = { authorization: `Bearer ${tokens.accessToken}` };
    await request(`https://www.googleapis.com/youtube/v3/videos/rate?${q}`, { method: 'POST', headers });
    // YouTube says yes to every like and drops some: ask the account what it kept.
    const kept = await request<{ items?: Array<{ rating?: string }> }>(`https://www.googleapis.com/youtube/v3/videos/getRating?id=${encodeURIComponent(videoId)}`, { headers }).then((r) => r.data?.items?.[0]?.rating, () => undefined);
    if (kept && kept !== 'like') throw new Error('YouTube accepted the like and did not keep it.');
  } else if (p === 'instagram') {
    await request(`https://graph.facebook.com/v26.0/${accountExternalId}/likes`, { form: { media_id: videoId, access_token: tokens.accessToken } });
  } else if (p === 'facebook') {
    await request(`https://graph.facebook.com/v25.0/${videoId}/likes`, { form: { access_token: tokens.accessToken } });
  } else {
    throw new Error(`${p} has no like for apps.`);
  }
}
