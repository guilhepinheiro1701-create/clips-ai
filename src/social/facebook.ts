/**
 * Facebook Reels on a Facebook Page, through the Graph API with Facebook
 * Login (graph.facebook.com). The same kind of Meta app as Instagram: the
 * owner can use one app for both (Settings › Social posting copies the
 * Instagram app when Facebook has none of its own).
 *
 * - Reels go to a Page, not a personal profile: Meta offers no publishing to
 *   profiles. The Page linked to the Instagram account is picked when there
 *   is one, else the first Page the owner allowed.
 * - Three phases: start (a video id), the bytes to rupload.facebook.com from
 *   here (Meta never downloads anything, so this server stays unreachable
 *   from the internet), finish with video_state=PUBLISHED. Then Meta
 *   processes it; check() follows the status until it is published.
 * - Tokens: the Page access token got from a long-lived user token does not
 *   expire, so there is nothing to refresh.
 * - A Meta app in development mode works for the Pages of people with a role
 *   on the app, with no app review.
 */
import { PlatformError, request } from './http';
import type { Connector, Tokens } from './types';
import { ALREADY_HERE, captionWithTags } from './types';

const VERSION = 'v21.0';
const GRAPH = `https://graph.facebook.com/${VERSION}`;
const DIALOG = `https://www.facebook.com/${VERSION}/dialog/oauth`;
const RUPLOAD = `https://rupload.facebook.com/video-upload/${VERSION}`;
const UPLOAD_ATTEMPTS = 3;
/** Facebook Reels: 3 to 90 seconds. */
export const FACEBOOK_REEL_SEC = { min: 3, max: 90 };

type TokenAnswer = { access_token: string; expires_in?: number };
type Page = { id: string; name: string; access_token?: string; picture?: { data?: { url?: string } }; instagram_business_account?: { id: string } };

/** The Page to post to: the one linked to Instagram if any, else the first that came with a token. */
export function pickPage(pages: Page[]): Page | null {
  const usable = pages.filter((p) => p.access_token);
  return usable.find((p) => p.instagram_business_account) ?? usable[0] ?? null;
}

/** What Meta says about an uploaded Reel, read as a step. */
export function readStatus(s: {
  video_status?: string;
  processing_phase?: { status?: string; error?: { message?: string } };
  publishing_phase?: { status?: string; publish_status?: string; error?: { message?: string } };
}): 'processing' | 'published' | { error: string } {
  const failed = [s.processing_phase, s.publishing_phase].find((p) => p?.status === 'error');
  if (s.video_status === 'error' || failed) {
    return { error: failed?.error?.message ?? 'no reason given' };
  }
  if (s.publishing_phase?.status === 'complete' || s.publishing_phase?.publish_status === 'published') return 'published';
  return 'processing';
}

/** Meta's permalink_url is sometimes a path ("/reel/123"). */
export function reelUrl(permalink: string | undefined, videoId: string): string {
  if (!permalink) return `https://www.facebook.com/reel/${videoId}`;
  return permalink.startsWith('http') ? permalink : `https://www.facebook.com${permalink.startsWith('/') ? '' : '/'}${permalink}`;
}

export const facebook: Connector = {
  platform: 'facebook',
  label: 'Facebook Reels',
  scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'business_management'],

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
    const q = new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri, code });
    const { data: short } = await request<TokenAnswer>(`${GRAPH}/oauth/access_token?${q}`);
    // A Page token got from a long-lived user token never expires.
    const ll = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      fb_exchange_token: short.access_token,
    });
    const { data: user } = await request<TokenAnswer>(`${GRAPH}/oauth/access_token?${ll}`);
    const fields = 'id,name,access_token,picture{url},instagram_business_account{id}';
    const { data } = await request<{ data?: Page[] }>(
      `${GRAPH}/me/accounts?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(user.access_token)}`,
    );
    const all = data.data ?? [];
    const page = pickPage(all.filter((p) => p.id === want)) ?? pickPage(all.filter((p) => !not?.includes(p.id)));
    if (!page) {
      if (not?.length && all.length) throw new Error(ALREADY_HERE);
      throw new Error(
        'No Facebook Page came back. Reels can only be posted to a Page: create one (or get admin on it) and pick it when Facebook asks.',
      );
    }
    const tokens: Tokens = { accessToken: page.access_token! };
    return { tokens, profile: { externalId: page.id, name: page.name, avatarUrl: page.picture?.data?.url } };
  },

  async refresh() {
    return null;
  },

  async start(tokens, post) {
    if (post.durationSec < FACEBOOK_REEL_SEC.min) throw new Error('Facebook Reels must be at least 3 seconds long.');
    if (post.durationSec > FACEBOOK_REEL_SEC.max) throw new Error('Facebook Reels can be at most 90 seconds long.');
    const pageUrl = `${GRAPH}/${post.accountExternalId}/video_reels`;
    const { data: started } = await request<{ video_id: string }>(pageUrl, {
      form: { upload_phase: 'start', access_token: tokens.accessToken },
    });
    const { readFile } = await import('node:fs/promises');
    const body = await readFile(post.file.path);
    // The upload host drops large bodies now and then; the same video id takes the bytes again.
    for (let attempt = 1; ; attempt++) {
      try {
        await request(`${RUPLOAD}/${started.video_id}`, {
          method: 'POST',
          headers: { authorization: `OAuth ${tokens.accessToken}`, offset: '0', file_size: String(post.file.size) },
          body,
        });
        break;
      } catch (err) {
        if (attempt >= UPLOAD_ATTEMPTS || (err instanceof PlatformError && err.authFailed)) throw err;
        await new Promise((r) => setTimeout(r, 5000 * attempt));
      }
    }
    await post.beforePublic?.();
    await request(pageUrl, {
      form: {
        upload_phase: 'finish',
        video_id: started.video_id,
        video_state: 'PUBLISHED',
        description: captionWithTags(post.caption || post.title, post.hashtags).slice(0, 2200),
        access_token: tokens.accessToken,
      },
    });
    return { status: 'processing', externalId: started.video_id };
  },

  async check(tokens, post) {
    const token = encodeURIComponent(tokens.accessToken);
    const { data } = await request<{ status?: Parameters<typeof readStatus>[0]; permalink_url?: string }>(
      `${GRAPH}/${post.externalId}?fields=status,permalink_url&access_token=${token}`,
    );
    const step = readStatus(data.status ?? {});
    if (typeof step === 'object') throw new Error(`Facebook could not publish the Reel: ${step.error}.`);
    if (step === 'processing') return { status: 'processing', externalId: post.externalId };
    return { status: 'published', externalId: post.externalId, url: reelUrl(data.permalink_url, post.externalId) };
  },
};
