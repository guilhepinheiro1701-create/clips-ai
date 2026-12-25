/**
 * TikTok Content Posting API, Direct Post, FILE_UPLOAD: the bytes are sent
 * from here, so TikTok never has to fetch anything from this server.
 *
 * - OAuth: a TikTok app of type Desktop, whose redirect URI may be
 *   http://localhost:<port>/... or http://127.0.0.1:<port>/... PKCE with the
 *   SHA-256 in hex (TikTok's own variant).
 * - Before posting, creator_info says which privacy levels this account may
 *   use and how long a video may be. An app TikTok has not audited may post
 *   only SELF_ONLY (private) videos, and only to private accounts.
 * - Until the app is audited, posts go to the creator's TikTok inbox instead
 *   (Upload, scope video.upload): TikTok notifies them and they finish and
 *   publish the draft in the app, with the privacy they choose there.
 * - Access tokens last 24 h, refresh tokens a year.
 */
import { PlatformError, readRange, request } from './http';
import { challengeS256Hex } from './pkce';
import type { Connector, Tokens } from './types';
import { captionWithTags } from './types';
import { TIKTOK_PUBLIC } from '@/lib/autopost';

const AUTH = 'https://www.tiktok.com/v2/auth/authorize/';
const API = 'https://open.tiktokapis.com/v2';

export const TIKTOK_PRIVACY = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'] as const;

const MB = 1024 * 1024;

type TokenAnswer = { access_token: string; refresh_token?: string; expires_in?: number; open_id?: string };
const toTokens = (t: TokenAnswer, previous?: Tokens): Tokens => ({
  accessToken: t.access_token,
  refreshToken: t.refresh_token ?? previous?.refreshToken,
  expiresAt: t.expires_in ? Date.now() + t.expires_in * 1000 : undefined,
});
const bearer = (t: Tokens) => ({ authorization: `Bearer ${t.accessToken}` });

export interface CreatorInfo {
  creator_username: string;
  creator_nickname: string;
  creator_avatar_url?: string;
  privacy_level_options: string[];
  comment_disabled: boolean;
  duet_disabled: boolean;
  stitch_disabled: boolean;
  max_video_post_duration_sec: number;
}

export async function creatorInfo(tokens: Tokens): Promise<CreatorInfo> {
  const { data } = await request<{ data: CreatorInfo }>(`${API}/post/publish/creator_info/query/`, {
    headers: bearer(tokens),
    json: {},
  });
  return data.data;
}

/**
 * How to cut a file into TikTok's chunks: one chunk up to 64 MB, else 10 MB
 * chunks with the remainder added to the last (TikTok allows a last chunk up
 * to 128 MB).
 */
export function tiktokChunks(size: number): { chunkSize: number; count: number; ranges: Array<[number, number]> } {
  if (size <= 64 * MB) return { chunkSize: size, count: 1, ranges: [[0, size]] };
  const chunkSize = 10 * MB;
  const count = Math.floor(size / chunkSize);
  const ranges: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) ranges.push([i * chunkSize, i === count - 1 ? size : (i + 1) * chunkSize]);
  return { chunkSize, count, ranges };
}

/** "public" / "private" from a generic caller, or TikTok's own value. */
export function tiktokPrivacy(privacy: string | null): string | null {
  if (!privacy) return null;
  if ((TIKTOK_PRIVACY as readonly string[]).includes(privacy)) return privacy;
  if (privacy === 'public') return 'PUBLIC_TO_EVERYONE';
  if (privacy === 'private') return 'SELF_ONLY';
  if (privacy === 'friends') return 'MUTUAL_FOLLOW_FRIENDS';
  if (privacy === 'followers') return 'FOLLOWER_OF_CREATOR';
  return null;
}

function sourceInfo(size: number) {
  const plan = tiktokChunks(size);
  return { source: 'FILE_UPLOAD', video_size: size, chunk_size: plan.chunkSize, total_chunk_count: plan.count };
}

async function uploadChunks(url: string, file: { path: string; size: number }): Promise<void> {
  for (const [a, b] of tiktokChunks(file.size).ranges) {
    await request(url, {
      method: 'PUT',
      headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${a}-${b - 1}/${file.size}` },
      body: await readRange(file.path, a, b),
    });
  }
}

/** Upload to the creator's TikTok inbox as a draft (no caption: TikTok's inbox API takes none). */
async function sendToInbox(tokens: Tokens, post: { file: { path: string; size: number } }) {
  const { data } = await request<{ data: { publish_id: string; upload_url: string } }>(`${API}/post/publish/inbox/video/init/`, {
    headers: bearer(tokens),
    json: { source_info: sourceInfo(post.file.size) },
  });
  await uploadChunks(data.data.upload_url, post.file);
  return { status: 'processing' as const, externalId: data.data.publish_id };
}

export const tiktok: Connector = {
  platform: 'tiktok',
  label: 'TikTok',
  scopes: ['user.info.basic', 'video.publish', 'video.upload'],

  authorizeUrl(cfg, { state, verifier, scopes }) {
    const q = new URLSearchParams({
      client_key: cfg.clientId,
      scope: (scopes ?? this.scopes).join(','),
      response_type: 'code',
      redirect_uri: cfg.redirectUri,
      state,
      code_challenge: challengeS256Hex(verifier),
      code_challenge_method: 'S256',
    });
    return `${AUTH}?${q}`;
  },

  async exchange(cfg, { code, verifier }) {
    const { data } = await request<TokenAnswer>(`${API}/oauth/token/`, {
      form: {
        client_key: cfg.clientId,
        client_secret: cfg.clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: cfg.redirectUri,
        code_verifier: verifier,
      },
    });
    if (!data.open_id) throw new Error('TikTok returned no account id.');
    const tokens = toTokens(data);
    const info = await creatorInfo(tokens);
    return {
      tokens,
      profile: {
        externalId: data.open_id,
        name: info.creator_nickname || info.creator_username,
        handle: info.creator_username,
        avatarUrl: info.creator_avatar_url,
      },
    };
  },

  async refresh(cfg, tokens) {
    if (!tokens.expiresAt || tokens.expiresAt - Date.now() > 300_000) return null;
    if (!tokens.refreshToken) return null;
    const { data } = await request<TokenAnswer>(`${API}/oauth/token/`, {
      form: {
        client_key: cfg.clientId,
        client_secret: cfg.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: tokens.refreshToken,
      },
    });
    return toTokens(data, tokens);
  },

  async start(tokens, post) {
    const info = await creatorInfo(tokens);
    if (info.max_video_post_duration_sec && post.durationSec > info.max_video_post_duration_sec) {
      throw new Error(`The video is ${Math.round(post.durationSec)} s; this account may post at most ${info.max_video_post_duration_sec} s.`);
    }
    // Only an audited app may post publicly; until then the video goes to the drafts inbox.
    if (!info.privacy_level_options.includes('PUBLIC_TO_EVERYONE')) return sendToInbox(tokens, post);
    const privacy = post.privacy ? tiktokPrivacy(post.privacy) : TIKTOK_PUBLIC;
    if (!privacy) throw new Error(`TikTok has no audience called ${post.privacy}.`);
    if (!info.privacy_level_options.includes(privacy)) {
      throw new Error(`TikTok does not allow ${privacy} for this account now (allowed: ${info.privacy_level_options.join(', ')}).`);
    }
    const plan = tiktokChunks(post.file.size);
    let data: { data: { publish_id: string; upload_url: string } };
    try {
      ({ data } = await request<{ data: { publish_id: string; upload_url: string } }>(`${API}/post/publish/video/init/`, {
        headers: bearer(tokens),
        json: {
          post_info: {
            title: captionWithTags(post.caption || post.title, post.hashtags).slice(0, 2200),
            privacy_level: privacy,
            disable_comment: info.comment_disabled || post.options.disableComment === true,
            disable_duet: info.duet_disabled || post.options.disableDuet === true,
            disable_stitch: info.stitch_disabled || post.options.disableStitch === true,
            brand_content_toggle: false,
            brand_organic_toggle: false,
            is_aigc: false,
          },
          source_info: sourceInfo(post.file.size),
        },
      }));
    } catch (err) {
      if (err instanceof PlatformError && err.message.includes('unaudited_client')) return sendToInbox(tokens, post);
      throw err;
    }
    await uploadChunks(data.data.upload_url, post.file);
    return { status: 'processing', externalId: data.data.publish_id };
  },

  async check(tokens, post) {
    const { data } = await request<{
      data: { status: string; fail_reason?: string; publicaly_available_post_id?: Array<string | number> };
    }>(`${API}/post/publish/status/fetch/`, { headers: bearer(tokens), json: { publish_id: post.externalId } });
    const s = data.data;
    if (s.status === 'FAILED') throw new Error(`TikTok could not publish the video: ${s.fail_reason ?? 'no reason given'}.`);
    // An inbox upload ends here: the creator publishes the draft from the TikTok app.
    if (s.status === 'SEND_TO_USER_INBOX') return { status: 'published', externalId: post.externalId, url: null };
    if (s.status !== 'PUBLISH_COMPLETE') return { status: 'processing', externalId: post.externalId };
    // A private (SELF_ONLY) post has no public id.
    const id = s.publicaly_available_post_id?.[0];
    return {
      status: 'published',
      externalId: id ? String(id) : post.externalId,
      url: id && post.accountHandle ? `https://www.tiktok.com/@${post.accountHandle}/video/${id}` : null,
    };
  },
};

/**
 * Confirms a TikTok @ exists, through TikTok's public creator embed
 * (oEmbed). TikTok gives apps no profile search, so this checks candidates
 * (the @ typed, or the @ the creator uses elsewhere); no follower counts.
 */
export async function lookupProfile(handle: string): Promise<{ handle: string; name: string } | null> {
  if (!/^[A-Za-z0-9._]{2,24}$/.test(handle)) return null;
  const url = encodeURIComponent(`https://www.tiktok.com/@${handle}`);
  try {
    const { data } = await request<{ author_name?: string; author_url?: string; html?: string }>(`https://www.tiktok.com/oembed?url=${url}`);
    const unique = /data-unique-id="([^"]+)"/.exec(data.html ?? '')?.[1] ?? handle;
    return data.author_url ? { handle: unique, name: data.author_name || unique } : null;
  } catch {
    return null; // 400: no such account (or a private one).
  }
}
