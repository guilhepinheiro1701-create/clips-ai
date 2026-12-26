/**
 * Instagram Reels through the Instagram Graph API with Facebook Login for
 * Business (graph.facebook.com).
 *
 * - The video goes up by resumable upload to rupload.facebook.com, from
 *   here: Meta never has to download it, so this server stays unreachable
 *   from the internet. Resumable uploads are offered only to Facebook Login
 *   apps, which is why this connector does not use "Instagram Login".
 * - Needs an Instagram Business or Creator account linked to a Facebook Page.
 * - A Meta app in development mode works for the accounts of the people who
 *   have a role on the app (the owner), with no app review. In development
 *   mode Meta accepts http://localhost redirect URIs.
 * - Tokens: long-lived user tokens (about 60 days), re-extended here when
 *   they have less than a week left. No refresh token exists.
 * - Publishing is two steps: the container is processed, then published.
 */
import { cleanPoll, pollAttachment } from '@/lib/poll';
import { PlatformError, request } from './http';
import type { Connector, Tokens } from './types';
import { ALREADY_HERE, captionWithTags } from './types';

const VERSION = 'v21.0';
const GRAPH = `https://graph.facebook.com/${VERSION}`;
/** Polls are newer than the version the rest was written against. */
const POLL_GRAPH = 'https://graph.facebook.com/v25.0';
const DIALOG = `https://www.facebook.com/${VERSION}/dialog/oauth`;
const RUPLOAD = `https://rupload.facebook.com/ig-api-upload/${VERSION}`;
const UPLOAD_ATTEMPTS = 4;
const RETRY_MS = 10_000;
const WEEK_MS = 7 * 24 * 3600 * 1000;

type TokenAnswer = { access_token: string; expires_in?: number };
const toTokens = (t: TokenAnswer): Tokens => ({
  accessToken: t.access_token,
  // Meta sometimes omits expires_in for long-lived tokens: assume 60 days.
  expiresAt: Date.now() + (t.expires_in ?? 60 * 24 * 3600) * 1000,
});

async function longLived(cfg: { clientId: string; clientSecret: string }, token: string): Promise<Tokens> {
  const q = new URLSearchParams({
    grant_type: 'fb_exchange_token',
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    fb_exchange_token: token,
  });
  const { data } = await request<TokenAnswer>(`${GRAPH}/oauth/access_token?${q}`);
  return toTokens(data);
}

/** The video again in the most ordinary shape Reels take: H.264 at 30 fps and a modest bitrate, AAC at 48 kHz, the index first. */
export const PLAIN = [
  '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1',
  '-vf', "scale='min(1080,iw)':-2,fps=30,format=yuv420p", '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.1', '-preset', 'veryfast',
  '-crf', '21', '-maxrate', '8M', '-bufsize', '16M', '-g', '60', '-sc_threshold', '0', '-bf', '2', '-flags', '+cgop',
  '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart',
];

async function plainCopy(file: string): Promise<Buffer> {
  const [{ mkdtemp, readFile, rm }, { tmpdir }, { join }, { runFfmpeg }] = await Promise.all([
    import('node:fs/promises'), import('node:os'), import('node:path'), import('@/video/ffmpeg'),
  ]);
  const dir = await mkdtemp(join(tmpdir(), 'clipforge-ig-'));
  try {
    const out = join(dir, 'plain.mp4');
    await runFfmpeg(['-i', file, ...PLAIN, out]);
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export const instagram: Connector = {
  platform: 'instagram',
  label: 'Instagram Reels',
  scopes: ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement', 'business_management'],

  authorizeUrl(cfg, { state, scopes }) {
    const q = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      state,
      response_type: 'code',
      scope: (scopes ?? this.scopes).join(','),
    });
    return `${DIALOG}?${q}`;
  },

  async exchange(cfg, { code, not, want }) {
    const q = new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      code,
    });
    const { data: short } = await request<TokenAnswer>(`${GRAPH}/oauth/access_token?${q}`);
    const tokens = await longLived(cfg, short.access_token);
    const fields = 'name,instagram_business_account{id,username,name,profile_picture_url}';
    const { data } = await request<{
      data?: Array<{ name: string; instagram_business_account?: { id: string; username: string; name?: string; profile_picture_url?: string } }>;
    }>(`${GRAPH}/me/accounts?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(tokens.accessToken)}`);
    const all = (data.data ?? []).flatMap((p) => p.instagram_business_account ?? []);
    const ig = all.find((a) => a.id === want) ?? all.find((a) => !not?.includes(a.id));
    if (!ig) {
      if (all.length) throw new Error(ALREADY_HERE);
      throw new Error(
        'No Instagram Business or Creator account was found. Link the Instagram account to a Facebook Page, and pick that Page when Facebook asks.',
      );
    }
    return { tokens, profile: { externalId: ig.id, name: ig.name || ig.username, handle: ig.username, avatarUrl: ig.profile_picture_url } };
  },

  async refresh(cfg, tokens) {
    if (!tokens.expiresAt || tokens.expiresAt - Date.now() > WEEK_MS) return null;
    return longLived(cfg, tokens.accessToken);
  },

  async start(tokens, post) {
    if (post.durationSec < 3) throw new Error('Instagram Reels must be at least 3 seconds long.');
    if (post.durationSec > 15 * 60) throw new Error('Instagram Reels can be at most 15 minutes long.');
    const { readFile } = await import('node:fs/promises');
    let body = await readFile(post.file.path);
    let plain = false;
    for (let attempt = 1; ; attempt++) {
      try {
        // A new container each time: one whose upload failed takes no more bytes
        // ("The ig container is not in the status to upload a video").
        const form = {
          media_type: 'REELS',
          upload_type: 'resumable',
          caption: captionWithTags(post.caption || post.title, post.hashtags).slice(0, 2200),
          share_to_feed: String(post.options.shareToFeed !== false),
          access_token: tokens.accessToken,
        };
        const container = (base: string, more: Record<string, string> = {}) =>
          request<{ id: string }>(`${base}/${post.accountExternalId}/media`, { form: { ...form, ...more } });
        const poll = cleanPoll(post.options.poll);
        // A poll Meta refuses costs the poll, never the post.
        const { data } = poll.length
          ? await container(POLL_GRAPH, { poll_attachment: pollAttachment(poll) }).catch((err) => {
              if (err instanceof PlatformError && err.authFailed) throw err;
              console.warn('[instagram] posting without the poll:', (err as Error).message);
              return container(GRAPH);
            })
          : await container(GRAPH);
        await request(`${RUPLOAD}/${data.id}`, {
          method: 'POST',
          headers: { authorization: `OAuth ${tokens.accessToken}`, offset: '0', file_size: String(body.length) },
          body,
        });
        return { status: 'processing', externalId: data.id };
      } catch (err) {
        if (attempt >= UPLOAD_ATTEMPTS || (err instanceof PlatformError && err.authFailed)) throw err;
        // Refused twice, the file is what Meta does not like: a few clips failed on every
        // day they were tried, while others went up in between. The rest get a plain copy.
        if (attempt >= 2 && !plain) {
          plain = true;
          body = (await plainCopy(post.file.path).catch(() => null)) ?? body;
        }
        await new Promise((r) => setTimeout(r, RETRY_MS * attempt));
      }
    }
  },

  async check(tokens, post) {
    const token = encodeURIComponent(tokens.accessToken);
    const { data: c } = await request<{ status_code?: string; status?: string }>(
      `${GRAPH}/${post.externalId}?fields=status_code,status&access_token=${token}`,
    );
    if (c.status_code === 'ERROR' || c.status_code === 'EXPIRED') {
      throw new Error(`Instagram could not process the video (${c.status_code}): ${c.status ?? 'no reason given'}.`);
    }
    if (c.status_code === 'PUBLISHED') {
      // Published on an earlier turn whose answer was lost: it is the account's newest post.
      const { data: last } = await request<{ data?: Array<{ id: string; permalink?: string }> }>(
        `${GRAPH}/${post.accountExternalId}/media?fields=id,permalink&limit=1&access_token=${token}`,
      ).catch(() => ({ data: {} as { data?: Array<{ id: string; permalink?: string }> } }));
      const media = last.data?.[0];
      return { status: 'published', externalId: media?.id ?? post.externalId, url: media?.permalink ?? null };
    }
    if (c.status_code !== 'FINISHED') return { status: 'processing', externalId: post.externalId };
    const { data: published } = await request<{ id: string }>(`${GRAPH}/${post.accountExternalId}/media_publish`, {
      form: { creation_id: post.externalId, access_token: tokens.accessToken },
    });
    const { data: media } = await request<{ permalink?: string }>(`${GRAPH}/${published.id}?fields=permalink&access_token=${token}`).catch(
      () => ({ data: {} as { permalink?: string } }),
    );
    // A Reel can go out while its poll fails to attach, so look. No answer means not known.
    const pollLive = post.poll
      ? await request<Record<string, unknown> | null>(`${POLL_GRAPH}/${published.id}/poll_attachment?access_token=${token}`).then(({ data }) => JSON.stringify(data ?? '').includes('option'), () => undefined)
      : undefined;
    return { status: 'published', externalId: published.id, url: media.permalink ?? null, ...(pollLive === undefined ? {} : { pollLive }) };
  },
};

/**
 * Looks up one Instagram professional account by its exact username
 * (Business Discovery). Instagram has no search by partial name for apps,
 * and personal accounts cannot be looked up: null then.
 */
export async function lookupUsername(
  tokens: Tokens,
  ownIgUserId: string,
  username: string,
): Promise<{ handle: string; name: string; avatarUrl: string | null; followers: number | null } | null> {
  if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) return null;
  const fields = `business_discovery.username(${username}){username,name,profile_picture_url,followers_count}`;
  try {
    const { data } = await request<{
      business_discovery?: { username: string; name?: string; profile_picture_url?: string; followers_count?: number };
    }>(`${GRAPH}/${ownIgUserId}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(tokens.accessToken)}`);
    const b = data.business_discovery;
    if (!b) return null;
    return { handle: b.username, name: b.name || b.username, avatarUrl: b.profile_picture_url ?? null, followers: b.followers_count ?? null };
  } catch (err) {
    // Meta answers "user not found" for unknown or personal accounts: nothing to suggest. Anything else is a real failure.
    if (/not found|cannot be found|does not exist|2207013|110\b/i.test((err as Error).message)) return null;
    throw err;
  }
}
