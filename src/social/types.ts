/**
 * Social posting: the shapes every platform connector shares.
 *
 * A connector knows one platform's OAuth and upload API and nothing about
 * the database; src/social/service.ts owns accounts, posts and scheduling.
 */

export const PLATFORMS = ['youtube', 'tiktok', 'instagram', 'facebook'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const isPlatform = (v: unknown): v is Platform => PLATFORMS.includes(v as Platform);

/** The developer app the owner made on the platform (Settings > Social posting). */
export interface AppConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms when the access token stops working. */
  expiresAt?: number;
}

export interface AccountProfile {
  externalId: string;
  name: string;
  handle?: string;
  avatarUrl?: string;
}

/** What a connector needs to post: the account, the text and the file. */
export interface PostInput {
  title: string;
  caption: string;
  hashtags: string[];
  privacy: string | null;
  options: Record<string, unknown>;
  file: { path: string; size: number };
  accountExternalId: string;
  accountHandle: string | null;
  /** Length of the rendered video, for the platforms' limits. */
  durationSec: number;
  /** Called right before the step that makes the video public, where that is a step of its own. */
  beforePublic?: () => Promise<void>;
}

/** Where a post stands after a step. */
export type StepResult =
  | { status: 'processing'; externalId: string }
  | { status: 'published'; externalId: string; url: string | null; pollLive?: boolean };

export interface Connector {
  platform: Platform;
  label: string;
  /** Scopes asked for, shown in the setup guide. */
  scopes: string[];
  /** `scopes` replaces the ones above, to ask for the metrics too. */
  authorizeUrl(cfg: AppConfig, a: { state: string; verifier: string; scopes?: string[] }): string;
  /**
   * One sign-in can bring several accounts. `not` are the ones already here,
   * when adding one that only likes; `want` is the one being connected again.
   */
  exchange(cfg: AppConfig, a: { code: string; verifier: string; not?: string[]; want?: string }): Promise<{ tokens: Tokens; profile: AccountProfile }>;
  /** A fresh token, or null when this one is still good. */
  refresh(cfg: AppConfig, tokens: Tokens): Promise<Tokens | null>;
  /** Upload and publish (or hand over to the platform's processing). */
  start(tokens: Tokens, post: PostInput): Promise<StepResult>;
  /** Follow a post the platform is still processing. */
  check(tokens: Tokens, post: { externalId: string; accountExternalId: string; accountHandle: string | null; poll?: boolean }): Promise<StepResult>;
}

/** Hashtags as the platforms want them in text: "#a #b". */
export function hashtagLine(tags: string[]): string {
  return tags
    .map((t) => t.trim().replace(/^#+/, '').replace(/\s+/g, ''))
    .filter(Boolean)
    .map((t) => `#${t}`)
    .join(' ');
}

/** Caption followed by its hashtags, the way TikTok and Instagram show them. */
export function captionWithTags(caption: string, tags: string[]): string {
  const line = hashtagLine(tags);
  // Two texts joined with a full stop leave "casamento?. Você".
  return [caption.trim().replace(/([?!…])\.(?=\s|$)/g, '$1'), line].filter(Boolean).join('\n\n');
}

/** Meta's sign-in goes through with the old choice unless the owner edits it there. */
export const ALREADY_HERE = 'Every account this sign-in gave is already here. Sign in again, choose to edit the previous settings and tick the other one.';
