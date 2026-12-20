/**
 * YouTube Data API v3: Shorts are ordinary uploads that are vertical and at
 * most 3 minutes long; YouTube files them under Shorts by itself.
 *
 * - OAuth: a Google Cloud "Desktop app" client, so a loopback redirect
 *   (http://127.0.0.1:<port>/...) needs no registration and nothing has to be
 *   reachable from the internet. PKCE S256.
 * - Upload: videos.insert, resumable (one session, the whole file in one PUT).
 * - Quota: 10,000 units a day per Cloud project; one upload costs about 1,600,
 *   so about 6 uploads a day unless Google raises it.
 * - A project that has not passed Google's API audit gets every upload locked
 *   to private, whatever privacyStatus says.
 */
import { request } from './http';
import { challengeS256 } from './pkce';
import type { Connector, Tokens } from './types';
import { hashtagLine } from './types';

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3/videos';

export const YOUTUBE_PRIVACY = ['public', 'unlisted', 'private'] as const;

type TokenAnswer = { access_token: string; refresh_token?: string; expires_in?: number };
const toTokens = (t: TokenAnswer, previous?: Tokens): Tokens => ({
  accessToken: t.access_token,
  refreshToken: t.refresh_token ?? previous?.refreshToken,
  expiresAt: t.expires_in ? Date.now() + t.expires_in * 1000 : undefined,
});
const bearer = (t: Tokens) => ({ authorization: `Bearer ${t.accessToken}` });

/** YouTube refuses < and > in titles and descriptions, and titles over 100 characters. */
const clean = (s: string) => s.replace(/[<>]/g, '');

/** Tags without '#', at most 500 characters together (YouTube counts quotes for tags with spaces). */
export function youtubeTags(tags: string[]): string[] {
  const out: string[] = [];
  let total = 0;
  for (const raw of tags) {
    const tag = clean(raw.trim().replace(/^#+/, ''));
    if (!tag) continue;
    const cost = tag.length + (tag.includes(' ') ? 2 : 0) + (out.length ? 1 : 0);
    if (total + cost > 500) break;
    out.push(tag);
    total += cost;
  }
  return out;
}

export const youtube: Connector = {
  platform: 'youtube',
  label: 'YouTube Shorts',
  scopes: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'],

  authorizeUrl(cfg, { state, verifier }) {
    const q = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      response_type: 'code',
      scope: this.scopes.join(' '),
      access_type: 'offline',
      // Without consent Google gives no refresh token on a second connect.
      prompt: 'consent',
      state,
      code_challenge: challengeS256(verifier),
      code_challenge_method: 'S256',
    });
    return `${AUTH}?${q}`;
  },

  async exchange(cfg, { code, verifier }) {
    const { data } = await request<TokenAnswer>(TOKEN, {
      form: {
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: cfg.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: verifier,
      },
    });
    const tokens = toTokens(data);
    const { data: ch } = await request<{ items?: Array<{ id: string; snippet: { title: string; customUrl?: string; thumbnails?: { default?: { url: string } } } }> }>(
      `${API}/channels?part=snippet&mine=true`,
      { headers: bearer(tokens) },
    );
    const channel = ch.items?.[0];
    if (!channel) throw new Error('This Google account has no YouTube channel.');
    return {
      tokens,
      profile: {
        externalId: channel.id,
        name: channel.snippet.title,
        handle: channel.snippet.customUrl,
        avatarUrl: channel.snippet.thumbnails?.default?.url,
      },
    };
  },

  async refresh(cfg, tokens) {
    if (!tokens.expiresAt || tokens.expiresAt - Date.now() > 120_000) return null;
    if (!tokens.refreshToken) return null;
    const { data } = await request<TokenAnswer>(TOKEN, {
      form: {
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: tokens.refreshToken,
        grant_type: 'refresh_token',
      },
    });
    return toTokens(data, tokens);
  },

  async start(tokens, post) {
    const tags = youtubeTags(post.hashtags);
    const line = hashtagLine(post.hashtags);
    const description = clean([post.caption.trim(), line].filter(Boolean).join('\n\n')).slice(0, 5000);
    const privacy = (YOUTUBE_PRIVACY as readonly string[]).includes(post.privacy ?? '') ? post.privacy! : 'public';
    const notify = post.options.notifySubscribers !== false;
    const { headers } = await request(`${UPLOAD}?uploadType=resumable&part=snippet,status&notifySubscribers=${notify}`, {
      headers: {
        ...bearer(tokens),
        'x-upload-content-length': String(post.file.size),
        'x-upload-content-type': 'video/mp4',
      },
      json: {
        snippet: {
          title: clean(post.title).trim().slice(0, 100) || 'Short',
          description,
          tags,
          categoryId: String(post.options.categoryId ?? '20'),
        },
        status: {
          privacyStatus: privacy,
          selfDeclaredMadeForKids: false,
          embeddable: true,
        },
      },
    });
    const session = headers.get('location');
    if (!session) throw new Error('YouTube gave no upload session.');
    const { readFile } = await import('node:fs/promises');
    const { data } = await request<{ id: string; status?: { uploadStatus?: string } }>(session, {
      method: 'PUT',
      headers: { ...bearer(tokens), 'content-type': 'video/mp4' },
      body: await readFile(post.file.path),
    });
    return { status: 'published', externalId: data.id, url: `https://www.youtube.com/shorts/${data.id}` };
  },

  async check(tokens, post) {
    const { data } = await request<{ items?: Array<{ status?: { uploadStatus?: string; failureReason?: string; rejectionReason?: string } }> }>(
      `${API}/videos?part=status&id=${encodeURIComponent(post.externalId)}`,
      { headers: bearer(tokens) },
    );
    const s = data.items?.[0]?.status;
    if (!s) throw new Error('YouTube no longer has this video.');
    if (s.uploadStatus === 'failed' || s.uploadStatus === 'rejected') {
      throw new Error(`YouTube ${s.uploadStatus} the video: ${s.failureReason ?? s.rejectionReason ?? 'no reason given'}.`);
    }
    return { status: 'published', externalId: post.externalId, url: `https://www.youtube.com/shorts/${post.externalId}` };
  },
};

/** A channel found by name, as the @-suggestions show it. */
export interface FoundChannel {
  handle: string;
  name: string;
  avatarUrl: string | null;
  followers: number | null;
}

/**
 * Channels matching what the owner is typing after @, with their @handle and
 * subscriber count. search.list costs 100 quota units (an upload about
 * 1,600), so callers cache the answers.
 */
export async function searchChannels(tokens: Tokens, q: string, max = 5): Promise<FoundChannel[]> {
  const { data: found } = await request<{ items?: Array<{ id?: { channelId?: string } }> }>(
    `${API}/search?part=id&type=channel&maxResults=${max}&q=${encodeURIComponent(q)}`,
    { headers: bearer(tokens) },
  );
  const ids = (found.items ?? []).map((i) => i.id?.channelId).filter(Boolean) as string[];
  if (!ids.length) return [];
  const { data } = await request<{
    items?: Array<{
      id: string;
      snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string } } };
      statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean };
    }>;
  }>(`${API}/channels?part=snippet,statistics&id=${ids.join(',')}`, { headers: bearer(tokens) });
  const byId = new Map((data.items ?? []).map((c) => [c.id, c]));
  return ids
    .map((id) => byId.get(id))
    .filter((c) => c?.snippet?.customUrl)
    .map((c) => ({
      handle: c!.snippet!.customUrl!.replace(/^@/, ''),
      name: c!.snippet!.title ?? c!.snippet!.customUrl!,
      avatarUrl: c!.snippet!.thumbnails?.default?.url ?? null,
      followers: c!.statistics?.hiddenSubscriberCount ? null : Number(c!.statistics?.subscriberCount ?? NaN) || null,
    }));
}

/** View counts of up to 50 of the channel's videos (videos.list, 1 quota unit). */
export async function videoViews(tokens: Tokens, ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!ids.length) return out;
  const { data } = await request<{ items?: Array<{ id: string; statistics?: { viewCount?: string } }> }>(
    `${API}/videos?part=statistics&id=${ids.slice(0, 50).map(encodeURIComponent).join(',')}`,
    { headers: bearer(tokens) },
  );
  for (const item of data.items ?? []) {
    const n = Number(item.statistics?.viewCount);
    if (Number.isFinite(n)) out.set(item.id, n);
  }
  return out;
}
