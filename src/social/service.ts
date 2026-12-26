/**
 * Social posting: developer-app settings, connected accounts, and posts.
 *
 * Connecting works without any public URL. The platform sends the browser
 * back to a redirect URI that nothing has to answer (a loopback address);
 * the owner copies that address from the browser bar into ClipForge, which
 * reads the code from it ("paste the URL" flow). When the redirect URI does
 * point at ClipForge's own /api/social/oauth/callback, that works too.
 *
 * Secrets (client secrets, OAuth tokens, PKCE verifiers) are sealed with
 * AES-256-GCM (src/ai/keys.ts) before they reach the database, and are never
 * returned to a browser or written to a log.
 *
 * A post is a row that moves scheduled > posting > (processing >) published,
 * or to failed / cancelled. The ticker started from instrumentation.ts runs
 * due posts and follows the ones a platform is still processing.
 */
import { cleanPoll, withPollLine } from '@/lib/poll';
import { inPortuguese } from '@/lib/errors-pt';
import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { NotificationLevel } from '@prisma/client';
import { prisma } from '@/lib/db';
import { notificationService } from '@/services/notifications';
import { push } from '@/services/push';
import { errors } from '@/lib/errors';
import { openKey, sealKey } from '@/ai/keys';
import { getStorage } from '@/storage';
import { PlatformError } from './http';
import { newVerifier } from './pkce';
import { youtube } from './youtube';
import { tiktok, creatorInfo, type CreatorInfo } from './tiktok';
import { instagram } from './instagram';
import { facebook } from './facebook';
import { LIKE_AFTER_MS, LIKE_SCOPES, everyLikeSetting, facebookPost, like, likeSettings } from './like';
import { facebookInsights, instagramInsights } from './insights/meta';
import { tiktokInsights } from './insights/tiktok';
import type { InsightReader } from './insights/types';
import { youtubeInsights } from './insights/youtube';
import { isPlatform, PLATFORMS, type AppConfig, type Connector, type Platform, type Tokens } from './types';
import { TIKTOK_PUBLIC } from '@/lib/autopost';
import { withCredit, withoutCredit } from '@/lib/music-moods';
import { musicCredit } from '@/services/music-library';

export const CONNECTORS: Record<Platform, Connector> = { youtube, tiktok, instagram, facebook };

/** Who reads the numbers back (src/services/analytics.ts serves them). */
export const INSIGHTS: Record<Platform, InsightReader> = { youtube: youtubeInsights, tiktok: tiktokInsights, instagram: instagramInsights, facebook: facebookInsights };

/** Redirect URIs that need nothing listening (see docs/SOCIAL_POSTING.md). */
export const DEFAULT_REDIRECT: Record<Platform, string> = {
  youtube: 'http://127.0.0.1:8085/clipforge/oauth',
  tiktok: 'http://localhost:8085/clipforge/oauth',
  instagram: 'http://localhost:8085/clipforge/oauth',
  facebook: 'http://localhost:8085/clipforge/oauth',
};

/** What each platform still asks of the owner, shown next to its settings. */
export const PLATFORM_NOTES: Record<Platform, string[]> = {
  youtube: [
    'Até o Google auditar seu projeto, todo envio entra como Privado. Você libera à mão no YouTube Studio.',
    'A cota é de 10.000 unidades por dia e cada envio gasta cerca de 1.600: dá uns 6 envios por dia.',
    'Deixe a tela de consentimento OAuth em “In production”. Em “Testing” a conexão expira em 7 dias.',
  ],
  tiktok: [
    'Até o TikTok auditar seu app, os vídeos chegam como aviso na Caixa de entrada do app do TikTok (não na pasta Rascunhos): publique por lá.',
    'Por este caminho o TikTok aceita 5 vídeos a cada 24 horas. O ClipForge segura os outros e manda quando abre vaga.',
    'O TikTok exige que você escolha quem pode ver cada post.',
  ],
  instagram: [
    'Precisa de uma conta Business ou Creator ligada a uma Página do Facebook.',
    'Em modo de desenvolvimento, o app da Meta já funciona nas contas de quem tem uma função nele, sem revisão.',
  ],
  facebook: [
    'Posta Reels de 3 a 90 segundos numa Página que você administra. A Meta não deixa apps postarem em perfis pessoais.',
    'Sem um app próprio, usa o do Instagram. Adicione a ele o produto “Facebook Login for Business” com a permissão pages_manage_posts e conecte.',
  ],
};

// --- Settings ---------------------------------------------------------------

const CONFIG_KEY = (p: Platform) => `social:${p}:config`;
const STATE_KEY = (state: string) => `socialOAuth:${state}`;
const STATE_TTL_MS = 30 * 60 * 1000;

const sealJson = (v: unknown) => sealKey(JSON.stringify(v));
function openJson<T>(sealed: string | null | undefined): T | null {
  if (!sealed) return null;
  const plain = openKey(sealed);
  if (!plain) return null;
  try {
    return JSON.parse(plain) as T;
  } catch {
    return null;
  }
}

/** The app saved for this platform itself (no borrowing). */
async function ownConfig(p: Platform): Promise<Partial<AppConfig> | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: CONFIG_KEY(p) } });
  const cfg = openJson<Partial<AppConfig>>(row?.value);
  return cfg?.clientId ? cfg : null;
}

/** Facebook and Instagram are the same kind of Meta app: Facebook uses Instagram's until it has its own. */
export async function appConfig(p: Platform): Promise<AppConfig | null> {
  const cfg = (await ownConfig(p)) ?? (p === 'facebook' ? await ownConfig('instagram') : null);
  if (!cfg?.clientId) return null;
  return { clientId: cfg.clientId, clientSecret: cfg.clientSecret ?? '', redirectUri: cfg.redirectUri || DEFAULT_REDIRECT[p] };
}

/** Settings may show the client id and redirect URI, and whether a secret is saved; never the secret. */
export async function configView(p: Platform) {
  const cfg = await appConfig(p);
  return {
    clientId: cfg?.clientId ?? '',
    hasSecret: Boolean(cfg?.clientSecret),
    redirectUri: cfg?.redirectUri ?? DEFAULT_REDIRECT[p],
    defaultRedirectUri: DEFAULT_REDIRECT[p],
    ready: Boolean(cfg?.clientId && cfg.clientSecret),
    /** Facebook running on the Instagram Meta app (nothing saved for Facebook itself). */
    sharedApp: p === 'facebook' && Boolean(cfg) && !(await ownConfig(p)) ? ('instagram' as const) : null,
  };
}

/** Change the developer app; an omitted field keeps its value, '' clears it. */
export async function saveConfig(p: Platform, change: Partial<AppConfig>): Promise<void> {
  // Facebook starting from the Instagram app keeps its secret when only the redirect URI changes.
  const own = (await ownConfig(p)) ?? (p === 'facebook' ? await ownConfig('instagram') : null);
  const current = own
    ? { clientId: own.clientId ?? '', clientSecret: own.clientSecret ?? '', redirectUri: own.redirectUri || DEFAULT_REDIRECT[p] }
    : { clientId: '', clientSecret: '', redirectUri: '' };
  const next = {
    clientId: change.clientId ?? current.clientId,
    clientSecret: change.clientSecret ?? current.clientSecret,
    redirectUri: change.redirectUri ?? (current.redirectUri === DEFAULT_REDIRECT[p] ? '' : current.redirectUri),
  };
  if (next.redirectUri) {
    let url: URL;
    try {
      url = new URL(next.redirectUri);
    } catch {
      throw errors.validation('The redirect URI must be a full URL, e.g. http://localhost:8085/clipforge/oauth.');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw errors.validation('The redirect URI must be http or https.');
  }
  if (!next.clientId && !next.clientSecret) {
    await prisma.appSetting.deleteMany({ where: { key: CONFIG_KEY(p) } });
    return;
  }
  const value = sealJson(next);
  await prisma.appSetting.upsert({ where: { key: CONFIG_KEY(p) }, create: { key: CONFIG_KEY(p), value }, update: { value } });
}

// --- Connecting an account --------------------------------------------------

interface PendingAuth {
  platform: Platform;
  userId: string;
  verifier: string;
  at: number;
  /** Asked for the permissions the numbers need, not only the ones for posting. */
  metrics?: boolean;
  /** Connecting another account of the owner's, which only likes; its id when it is one that is already here. */
  fan?: boolean | string;
}

const METRICS_KEY = (p: Platform) => `social:${p}:metrics`;

/**
 * Start connecting: the address to open, and where the platform will send the browser back.
 *
 * `metrics` asks for the permissions behind the numbers as well. TikTok and
 * Meta refuse the whole sign-in when the developer app does not have one of
 * them, so there it is only asked on request, or once it has worked before.
 * The like permission is asked for while "like our own posts" is on there.
 */
export async function startConnect(userId: string, p: Platform, wanted?: boolean, fan: boolean | string = false): Promise<{ authorizeUrl: string; redirectUri: string }> {
  const cfg = await appConfig(p);
  if (!cfg?.clientId || !cfg.clientSecret) throw errors.validation(`Add the ${CONNECTORS[p].label} app's client id and secret first.`);
  // Forget connection attempts nobody finished.
  const old = await prisma.appSetting.findMany({ where: { key: { startsWith: 'socialOAuth:' } } });
  const stale = old.filter((r) => Date.now() - (openJson<PendingAuth>(r.value)?.at ?? 0) > STATE_TTL_MS).map((r) => r.key);
  if (stale.length) await prisma.appSetting.deleteMany({ where: { key: { in: stale } } });

  if (fan && !LIKE_SCOPES[p]) throw errors.validation(`${CONNECTORS[p].label} does not let apps like videos.`);
  if (fan === true && (await fansOf(userId, p)).length >= FANS_MOST) throw errors.validation('Three other accounts per network is the most.');
  const metrics = !fan && (wanted ?? (p === 'youtube' || Boolean(await prisma.appSetting.findUnique({ where: { key: METRICS_KEY(p) } }))));
  const likes = fan || (await likeSettings(userId))[p] ? LIKE_SCOPES[p] : undefined;
  const state = randomBytes(24).toString('base64url');
  const verifier = newVerifier();
  await prisma.appSetting.create({ data: { key: STATE_KEY(state), value: sealJson({ platform: p, userId, verifier, at: Date.now(), metrics, fan } satisfies PendingAuth) } });
  return { authorizeUrl: CONNECTORS[p].authorizeUrl(cfg, { state, verifier, scopes: [...(fan ? fanScopes(p) : CONNECTORS[p].scopes), ...(metrics ? Object.keys(INSIGHTS[p].scopes) : []), ...(likes ? [likes] : [])] }), redirectUri: cfg.redirectUri };
}

/** The code and state from the address the platform sent the browser to (or just its query string). */
export function parseReturnUrl(pasted: string): { code: string; state: string } {
  const text = pasted.trim();
  let params: URLSearchParams;
  try {
    params = new URL(text).searchParams;
  } catch {
    params = new URLSearchParams(text.replace(/^[^?]*\?/, ''));
  }
  const denied = params.get('error_description') ?? params.get('error');
  if (denied) throw errors.validation(`The platform did not grant access: ${denied}`);
  const code = params.get('code');
  const state = params.get('state');
  if (!code || !state) throw errors.validation('That address has no code: copy the whole address from the browser bar after approving.');
  // Meta appends "#_=_" to the redirect.
  return { code: code.replace(/#_=_$/, ''), state: state.replace(/#_=_$/, '') };
}

/** Finish connecting with the pasted address: exchange the code and keep the account. */
export async function finishConnect(userId: string, pasted: string) {
  const { code, state } = parseReturnUrl(pasted);
  const row = await prisma.appSetting.findUnique({ where: { key: STATE_KEY(state) } });
  const pending = openJson<PendingAuth>(row?.value);
  // One use only, whatever happens next.
  if (row) await prisma.appSetting.deleteMany({ where: { key: row.key } });
  if (!pending || pending.userId !== userId || Date.now() - pending.at > STATE_TTL_MS) {
    throw errors.validation('This connection attempt expired or was already used. Click Connect again.');
  }
  const cfg = await appConfig(pending.platform);
  if (!cfg) throw errors.validation('The developer app settings were removed. Add them again.');
  const connector = CONNECTORS[pending.platform];
  let result: Awaited<ReturnType<Connector['exchange']>>;
  try {
    const here = pending.fan
      ? [...(await prisma.socialAccount.findMany({ where: { userId, platform: pending.platform } })), ...(await fansOf(userId, pending.platform))].map((a) => a.externalId)
      : undefined;
    result = await connector.exchange(cfg, { code, verifier: pending.verifier, not: here, want: typeof pending.fan === 'string' ? pending.fan : undefined });
  } catch (err) {
    throw errors.validation(`${connector.label}: ${(err as Error).message}`);
  }
  if (pending.fan) return saveFan(userId, pending.platform, result);
  if (pending.metrics) await prisma.appSetting.upsert({ where: { key: METRICS_KEY(pending.platform) }, create: { key: METRICS_KEY(pending.platform), value: '1' }, update: {} });
  const { tokens, profile } = result;
  const data = {
    name: profile.name,
    handle: profile.handle ?? null,
    avatarUrl: profile.avatarUrl ?? null,
    tokens: sealJson(tokens),
    expiresAt: tokens.expiresAt ? new Date(tokens.expiresAt) : null,
    lastError: null,
  };
  const account = await prisma.socialAccount.upsert({
    where: { userId_platform_externalId: { userId, platform: pending.platform, externalId: profile.externalId } },
    create: { userId, platform: pending.platform, externalId: profile.externalId, ...data },
    update: data,
  });
  return accountDto(account);
}

type AccountRow = Awaited<ReturnType<typeof prisma.socialAccount.findFirstOrThrow>>;

export function accountDto(a: AccountRow) {
  return {
    id: a.id,
    platform: a.platform as Platform,
    externalId: a.externalId,
    name: a.name,
    handle: a.handle,
    avatarUrl: a.avatarUrl,
    expiresAt: a.expiresAt,
    lastError: a.lastError,
    connectedAt: a.createdAt,
  };
}

export async function listAccounts(userId: string) {
  const rows = await prisma.socialAccount.findMany({ where: { userId }, orderBy: [{ platform: 'asc' }, { createdAt: 'asc' }] });
  return rows.map(accountDto);
}

export async function removeAccount(userId: string, id: string): Promise<void> {
  const { count } = await prisma.socialAccount.deleteMany({ where: { id, userId } });
  if (!count) throw errors.notFound('Account');
}

/**
 * The owner's other accounts, that like what the posting one posted. They are
 * not SocialAccounts, so nothing can ever be posted with them. Kept sealed,
 * like every login. `on` says since when one likes. A few of the owner's own
 * accounts and no more: many accounts liking the same videos is what the
 * networks punish as fake engagement.
 */
export interface Fan { userId: string; platform: Platform; externalId: string; name: string; handle: string | null; avatarUrl: string | null; tokens: Tokens; on: string | null }
const FANS_MOST = 3;
const FAN = 'socialFan:';
const fanKey = (f: Pick<Fan, 'userId' | 'platform' | 'externalId'>) => `${FAN}${f.userId}:${f.platform}:${f.externalId}`;
/** What a login that only likes asks for: to know whose it is, and never to publish. */
const FAN_SCOPES: Partial<Record<Platform, string[]>> = {
  youtube: ['https://www.googleapis.com/auth/youtube.readonly'],
  instagram: ['instagram_basic', 'pages_show_list', 'pages_read_engagement', 'business_management'],
  facebook: ['pages_show_list', 'pages_read_engagement', 'business_management'],
};
const fanScopes = (p: Platform) => FAN_SCOPES[p] ?? [];

/** Up to 1.23.0 a network had one, under a key without its id: such a row moves the first time it is read. */
async function readFans(prefix: string): Promise<Fan[]> {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: prefix } }, orderBy: { key: 'asc' } });
  const fans: Fan[] = [];
  for (const row of rows) {
    const fan = openJson<Fan>(row.value);
    if (!fan) continue;
    if (row.key !== fanKey(fan)) {
      await keepFan(fan);
      await prisma.appSetting.deleteMany({ where: { key: row.key } });
    }
    if (!fans.some((f) => fanKey(f) === fanKey(fan))) fans.push(fan);
  }
  return fans;
}
export const fansOf = (userId: string, p: Platform) => readFans(`${FAN}${userId}:${p}`);

async function fanOf(userId: string, p: Platform, id: string): Promise<Fan> {
  const fan = (await fansOf(userId, p)).find((f) => f.externalId === id);
  if (!fan) throw errors.notFound('Account');
  return fan;
}

async function keepFan(fan: Fan): Promise<void> {
  const key = fanKey(fan);
  const value = sealJson(fan);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

async function saveFan(userId: string, platform: Platform, { tokens, profile }: Awaited<ReturnType<Connector['exchange']>>) {
  if (await prisma.socialAccount.findFirst({ where: { userId, platform, externalId: profile.externalId } })) {
    throw errors.validation('That is the account that posts. Sign in with the other one to like from it.');
  }
  const fans = await fansOf(userId, platform);
  const before = fans.find((f) => f.externalId === profile.externalId);
  if (!before && fans.length >= FANS_MOST) throw errors.validation('Three other accounts per network is the most.');
  const fan: Fan = {
    userId, platform, externalId: profile.externalId, name: profile.name, handle: profile.handle ?? null, avatarUrl: profile.avatarUrl ?? null,
    // It is added for one thing only, so it starts on; connecting again keeps the owner's choice.
    tokens, on: before ? before.on : new Date().toISOString(),
  };
  await keepFan(fan);
  return { id: `fan:${platform}:${fan.externalId}`, platform, externalId: fan.externalId, name: fan.name, handle: fan.handle, avatarUrl: fan.avatarUrl, expiresAt: null, lastError: null, connectedAt: new Date() };
}

export async function switchFan(userId: string, p: Platform, id: string, on: boolean): Promise<void> {
  const fan = await fanOf(userId, p, id);
  await keepFan({ ...fan, on: on ? fan.on ?? new Date().toISOString() : null });
}

export async function removeFan(userId: string, p: Platform, id: string): Promise<void> {
  await prisma.appSetting.deleteMany({ where: { key: fanKey(await fanOf(userId, p, id)) } });
}

export async function fanTokens(fan: Fan): Promise<Tokens> {
  const cfg = await appConfig(fan.platform);
  if (!cfg) throw new Error(`The ${CONNECTORS[fan.platform].label} developer app is not set up in Settings.`);
  const fresh = await CONNECTORS[fan.platform].refresh(cfg, fan.tokens);
  if (!fresh) return fan.tokens;
  await keepFan({ ...fan, tokens: fresh });
  return fresh;
}

/** A working access token for the account, refreshed (and saved) when it is about to expire. */
export async function tokensFor(account: AccountRow): Promise<Tokens> {
  const p = account.platform as Platform;
  const tokens = openJson<Tokens>(account.tokens);
  if (!tokens) throw new Error('The saved login can no longer be read (AUTH_SECRET changed?). Connect the account again.');
  const cfg = await appConfig(p);
  if (!cfg) throw new Error(`The ${CONNECTORS[p].label} developer app is not set up in Settings.`);
  const fresh = await CONNECTORS[p].refresh(cfg, tokens);
  if (!fresh) return tokens;
  await prisma.socialAccount.update({
    where: { id: account.id },
    data: { tokens: sealJson(fresh), expiresAt: fresh.expiresAt ? new Date(fresh.expiresAt) : null, lastError: null },
  });
  return fresh;
}

export async function tiktokCreatorInfo(userId: string, accountId: string): Promise<CreatorInfo> {
  const account = await prisma.socialAccount.findFirst({ where: { id: accountId, userId, platform: 'tiktok' } });
  if (!account) throw errors.notFound('TikTok account');
  try {
    return await creatorInfo(await tokensFor(account));
  } catch (err) {
    throw errors.validation((err as Error).message);
  }
}

// --- Posts ------------------------------------------------------------------

// Kept on the process: the ticker and the API routes are separate bundles, each with its own copy of this module.
const locks = globalThis as unknown as { __socialCreate?: Promise<unknown>; __socialTick?: Promise<void> | null };

export const ACTIVE = ['scheduled', 'posting', 'processing', 'published'];
const AHEAD = ['scheduled', 'posting', 'processing'];
const OVER = ['published', 'failed', 'cancelled'];

export interface PostTarget {
  accountId: string;
  title: string;
  caption: string;
  hashtags: string[];
  privacy?: string | null;
  options?: Record<string, unknown>;
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** The clip's latest finished render, or a clear error. */
async function finishedRender(userId: string, clipId: string) {
  const clip = await prisma.clip.findFirst({
    where: { id: clipId, project: { userId } },
    select: {
      id: true,
      renderJobs: { where: { status: 'COMPLETED', outputKey: { not: null } }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, outputKey: true, durationSec: true } },
    },
  });
  if (!clip) throw errors.notFound('Clip');
  const render = clip.renderJobs[0];
  if (!render?.outputKey) throw errors.validation('Render the clip first: only a rendered MP4 can be posted.');
  return render as { id: string; outputKey: string; durationSec: number };
}

/**
 * Queue a clip on one or more accounts, now or at `scheduleAt`. The same video
 * is never posted twice on one platform (the championship rule): a clip, or a
 * file with the same bytes, that already has a live post there is refused.
 */
export async function createPosts(userId: string, input: { clipId: string; targets: PostTarget[]; scheduleAt?: Date | null }) {
  // One at a time: two presses of the same button must not both find the platform free.
  const turn = (locks.__socialCreate ?? Promise.resolve()).then(() => queuePosts(userId, input));
  locks.__socialCreate = turn.catch(() => {});
  return turn;
}

async function queuePosts(userId: string, input: { clipId: string; targets: PostTarget[]; scheduleAt?: Date | null }) {
  if (!input.targets.length) throw errors.validation('Pick at least one account.');
  const render = await finishedRender(userId, input.clipId);
  const accounts = await prisma.socialAccount.findMany({ where: { userId, id: { in: input.targets.map((t) => t.accountId) } } });
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const platforms = input.targets.map((t) => byId.get(t.accountId)?.platform);
  if (platforms.some((p) => !p)) throw errors.notFound('Account');
  if (new Set(platforms).size !== platforms.length) throw errors.validation('One account per platform: the same video may not go twice to one platform.');

  const local = await getStorage().toLocalPath(render.outputKey);
  let videoHash: string;
  try {
    videoHash = await sha256(local.path);
  } finally {
    await local.cleanup();
  }

  const existing = await prisma.socialPost.findMany({
    where: { platform: { in: platforms as string[] }, status: { in: ACTIVE }, userId, OR: [{ clipId: input.clipId }, { videoHash }] },
    select: { platform: true, status: true, url: true },
  });
  if (existing.length) {
    const list = existing.map((e) => `${CONNECTORS[e.platform as Platform]?.label ?? e.platform} (${e.status}${e.url ? `: ${e.url}` : ''})`).join(', ');
    throw errors.conflict(`This video was already posted or queued on ${list}. Each video goes once per platform.`);
  }

  for (const t of input.targets) {
    const p = byId.get(t.accountId)!.platform as Platform;
    if (p === 'youtube' && !t.title.trim()) throw errors.validation('YouTube needs a title.');
    if (p === 'youtube' && render.durationSec > 180) throw errors.validation('YouTube Shorts can be at most 3 minutes long.');
  }

  const credit = await musicCredit(input.clipId);
  const when = input.scheduleAt && input.scheduleAt.getTime() > Date.now() ? input.scheduleAt : new Date();
  const created = await prisma.$transaction(
    input.targets.map((t) =>
      prisma.socialPost.create({
        data: {
          userId,
          clipId: input.clipId,
          accountId: t.accountId,
          platform: byId.get(t.accountId)!.platform,
          renderJobId: render.id,
          videoHash,
          title: t.title.trim(),
          caption: withCredit(t.caption.trim(), credit),
          hashtags: t.hashtags,
          privacy: t.privacy || (byId.get(t.accountId)!.platform === 'tiktok' ? TIKTOK_PUBLIC : null),
          options: (t.options ?? {}) as object,
          scheduledAt: when,
        },
        include: postInclude,
      }),
    ),
  );
  if (when.getTime() <= Date.now() + 1000) kick();
  return created.map(postDto);
}

/**
 * Point the posts of a clip that still wait for their time at its newest
 * render. A post keeps the file it was approved with, so an edit made later
 * does not reach it by itself: this is the deliberate step that does.
 */
export async function refreshScheduled(userId: string, clipId: string) {
  const render = await finishedRender(userId, clipId);
  const busy = await prisma.renderJob.findFirst({ where: { clipId, status: { in: ['PENDING', 'RUNNING'] } }, select: { id: true } });
  if (busy) throw errors.conflict('The clip is still rendering. Try again when it is done.');
  const local = await getStorage().toLocalPath(render.outputKey);
  let videoHash: string;
  try {
    videoHash = await sha256(local.path);
  } finally {
    await local.cleanup();
  }
  const credit = await musicCredit(clipId);
  const waiting = await prisma.socialPost.findMany({ where: { userId, clipId, status: 'scheduled' }, select: { id: true, platform: true, caption: true, renderJobId: true, scheduledAt: true } });
  let updated = 0;
  for (const p of waiting) {
    // The status again in the filter: a post that started going out in the meantime keeps its file.
    updated += (await prisma.socialPost.updateMany({ where: { id: p.id, status: 'scheduled' }, data: { renderJobId: render.id, videoHash, caption: withCredit(withoutCredit(p.caption), credit) } })).count;
  }
  return { clipId, renderJobId: render.id, updated, posts: waiting.map((p) => ({ id: p.id, platform: p.platform, scheduledAt: p.scheduledAt })) };
}

const postInclude = { account: { select: { name: true, handle: true } }, clip: { select: { title: true, projectId: true } } } as const;
type PostRow = Awaited<ReturnType<typeof prisma.socialPost.findFirstOrThrow<{ include: typeof postInclude }>>>;

export function postDto(p: PostRow) {
  return {
    id: p.id,
    clipId: p.clipId,
    clipTitle: p.clip?.title ?? null,
    projectId: p.clip?.projectId ?? null,
    platform: p.platform as Platform,
    accountId: p.accountId,
    accountName: p.account?.handle ? `@${p.account.handle}` : (p.account?.name ?? null),
    title: p.title,
    caption: p.caption,
    hashtags: p.hashtags,
    privacy: p.privacy,
    poll: cleanPoll(optionsOf(p).poll),
    /** Instagram only, once out: whether the poll is really on the post. */
    pollLive: (optionsOf(p).pollLive as boolean | undefined) ?? null,
    status: p.status,
    scheduledAt: p.scheduledAt,
    startedAt: p.startedAt,
    publishedAt: p.publishedAt,
    url: p.url,
    error: inPortuguese(p.error),
    /** What the platform last reported (YouTube for now). */
    views: p.views,
    createdAt: p.createdAt,
  };
}
export type PostDto = ReturnType<typeof postDto>;

/** A copy is seen by as many people as the post it comes from: public stays public, anything else stays closed. */
const copiedPrivacy = (to: Platform, from: string | null) =>
  to !== 'tiktok' && to !== 'youtube' ? null : from && !['public', TIKTOK_PUBLIC].includes(from) ? (to === 'tiktok' ? 'SELF_ONLY' : 'private') : to === 'tiktok' ? TIKTOK_PUBLIC : 'public';

/**
 * Puts every clip that is scheduled (or published) on `from` but missing on
 * `to` on `to` too, with the same caption, hashtags and time (a time already
 * past becomes now). Used when a platform is connected after the posts were
 * planned: Facebook copies Instagram. Clips over the target's length limit
 * are skipped. `dryRun` lists what would be queued.
 */
export async function copyScheduled(
  userId: string,
  input: { from: Platform; to: Platform; includePublished?: boolean; dryRun?: boolean },
): Promise<{ queued: Array<{ clipId: string; title: string; scheduledAt: string; postId?: string }>; skipped: Array<{ clipId: string; title: string; reason: string }> }> {
  const account = await prisma.socialAccount.findFirst({ where: { userId, platform: input.to }, orderBy: { createdAt: 'asc' } });
  if (!account) throw errors.validation(`No ${CONNECTORS[input.to].label} account is connected (Settings > Social posting).`);
  const sources = await prisma.socialPost.findMany({
    where: { userId, platform: input.from, clipId: { not: null }, status: { in: input.includePublished ? ['scheduled', 'published'] : ['scheduled'] } },
    orderBy: { scheduledAt: 'asc' },
    select: { clipId: true, title: true, caption: true, hashtags: true, privacy: true, options: true, scheduledAt: true, clip: { select: { title: true } } },
  });
  const taken = new Set(
    (await prisma.socialPost.findMany({ where: { userId, platform: input.to, status: { in: ACTIVE }, clipId: { not: null } }, select: { clipId: true } })).map(
      (p) => p.clipId,
    ),
  );
  const maxSec = input.to === 'facebook' ? 90 : input.to === 'youtube' ? 180 : input.to === 'instagram' ? 15 * 60 : 10 * 60;
  const queued: Array<{ clipId: string; title: string; scheduledAt: string; postId?: string }> = [];
  const skipped: Array<{ clipId: string; title: string; reason: string }> = [];
  for (const src of sources) {
    const clipId = src.clipId!;
    const title = src.clip?.title || src.title;
    if (taken.has(clipId)) continue;
    taken.add(clipId);
    try {
      const render = await finishedRender(userId, clipId);
      if (render.durationSec > maxSec) {
        skipped.push({ clipId, title, reason: `${Math.round(render.durationSec)} s: ${CONNECTORS[input.to].label} takes at most ${maxSec} s` });
        continue;
      }
      const at = src.scheduledAt.getTime() > Date.now() ? src.scheduledAt : new Date();
      if (input.dryRun) {
        queued.push({ clipId, title, scheduledAt: at.toISOString() });
        continue;
      }
      const [post] = await createPosts(userId, {
        clipId,
        targets: [{ accountId: account.id, title: src.title || title, caption: src.caption, hashtags: src.hashtags, privacy: copiedPrivacy(input.to, src.privacy), options: optionsOf(src).poll ? { poll: optionsOf(src).poll } : {} }],
        scheduleAt: at,
      });
      queued.push({ clipId, title, scheduledAt: at.toISOString(), postId: post?.id });
    } catch (err) {
      skipped.push({ clipId, title, reason: (err as Error).message });
    }
  }
  return { queued, skipped };
}

export async function listPosts(userId: string, filter: { clipId?: string; id?: string; limit?: number } = {}) {
  const read = (status: string[], take?: number) => prisma.socialPost.findMany({
    where: { userId, status: { in: status }, ...(filter.clipId ? { clipId: filter.clipId } : {}), ...(filter.id ? { id: filter.id } : {}) },
    orderBy: { createdAt: 'desc' },
    ...(take ? { take } : {}),
    include: postInclude,
  });
  // The limit is for what is over. A post still to go out is never left off, however long ago it was queued.
  const [ahead, over] = await Promise.all([read(AHEAD), read(OVER, Math.min(filter.limit ?? 100, 200))]);
  return [...ahead, ...over].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map(postDto);
}

/** How many posts there are in each state, all of them. */
export async function countPosts(userId: string): Promise<Record<string, number>> {
  const rows = await prisma.socialPost.groupBy({ by: ['status'], where: { userId }, _count: { _all: true } });
  return Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
}

/**
 * Change a post that still waits for its time: its words, its time, or both.
 * One the posting mode queued becomes the owner's own, so a later change of
 * mode does not take it back.
 */
export async function editPost(userId: string, id: string, change: { title?: string; caption?: string; hashtags?: string[]; poll?: string[]; at?: Date }) {
  const post = await prisma.socialPost.findFirst({ where: { id, userId } });
  if (!post) throw errors.notFound('Post');
  if (change.at && change.at.getTime() < Date.now()) throw errors.validation('That time has already passed.');
  if (change.title !== undefined && post.platform === 'youtube' && !change.title.trim()) throw errors.validation('YouTube needs a title.');
  const caption = change.caption === undefined ? undefined : withCredit(change.caption.trim(), post.clipId ? await musicCredit(post.clipId) : null);
  const { count } = await prisma.socialPost.updateMany({
    where: { id, status: 'scheduled' },
    data: {
      ...(change.title !== undefined ? { title: change.title.trim() } : {}),
      ...(caption !== undefined ? { caption } : {}),
      ...(change.hashtags ? { hashtags: change.hashtags } : {}),
      ...(change.at ? { scheduledAt: change.at, error: null } : {}),
      options: { ...optionsOf(post), auto: undefined, ...(change.poll ? { poll: change.poll.length ? cleanPoll(change.poll) : undefined } : {}), ...(change.at ? { heldSince: undefined } : {}) } as object,
    },
  });
  if (!count) throw errors.conflict('Only a post that has not started can be changed.');
  return (await listPosts(userId, { id }))[0];
}

/** Cancel a post that has not started, or queue a failed one again: now, or at a time to come. */
export async function changePost(userId: string, id: string, action: 'cancel' | 'retry', at?: Date | null) {
  const post = await prisma.socialPost.findFirst({ where: { id, userId } });
  if (!post) throw errors.notFound('Post');
  if (action === 'cancel') {
    const { count } = await prisma.socialPost.updateMany({ where: { id, status: 'scheduled' }, data: { status: 'cancelled' } });
    if (!count) throw errors.conflict('Only a post that has not started can be cancelled.');
  } else {
    if (post.status !== 'failed' && post.status !== 'cancelled') throw errors.conflict('Only a failed or cancelled post can be tried again.');
    const clash = await prisma.socialPost.findFirst({
      where: {
        id: { not: id },
        userId,
        platform: post.platform,
        status: { in: ACTIVE },
        OR: [...(post.clipId ? [{ clipId: post.clipId }] : []), ...(post.videoHash ? [{ videoHash: post.videoHash }] : [])],
      },
    });
    if (clash) throw errors.conflict('This video already has a live post on that platform.');
    // Connecting an account again makes a new one: the post goes to it.
    const accountId = post.accountId ?? (await prisma.socialAccount.findFirst({ where: { userId, platform: post.platform }, orderBy: { createdAt: 'asc' } }))?.id;
    if (!accountId) throw errors.validation(`No ${CONNECTORS[post.platform as Platform]?.label ?? post.platform} account is connected.`);
    await prisma.socialPost.update({ where: { id }, data: { accountId, status: 'scheduled', scheduledAt: at && at.getTime() > Date.now() ? at : new Date(), options: { ...optionsOf(post), heldSince: undefined, private: undefined, again: undefined } as object, error: null, externalId: null, startedAt: null } });
    kick();
  }
  return (await listPosts(userId, { id }))[0];
}

// --- Running posts ----------------------------------------------------------

/** Longest a platform may keep a post "processing" before it counts as failed. */
const PROCESSING_LIMIT_MS = 2 * 3600 * 1000;

async function fail(id: string, err: unknown, accountId?: string | null) {
  const message = (err as Error).message?.slice(0, 1000) || 'Unknown error';
  const post = await prisma.socialPost.update({ where: { id }, data: { status: 'failed', error: message } });
  if (accountId && err instanceof PlatformError && err.authFailed) {
    await prisma.socialAccount.updateMany({ where: { id: accountId }, data: { lastError: 'The platform no longer accepts this login: connect the account again.' } });
  }
  await announce(post);
}

/** Tell the owner (inbox and phone) that a post went live or failed. */
async function announce(post: { id: string; clipId: string | null; userId: string; platform: string; title: string; caption: string; status: string; url: string | null; error: string | null }) {
  const label = isPlatform(post.platform) ? CONNECTORS[post.platform].label : post.platform;
  const what = (post.title || post.caption).split('\n')[0].slice(0, 120) || 'Clip';
  const published = post.status === 'published';
  // TikTok without a link only reached the owner's inbox: it is not public until they publish it there.
  const draft = published && post.platform === 'tiktok' && !post.url;
  const title = draft ? 'Falta publicar no TikTok' : published ? `Postado no ${label}` : `Falhou no ${label}`;
  const body = draft ? `${what}\nAbra o aviso na Caixa de entrada do app do TikTok.` : published ? what : `${what}\n${inPortuguese(post.error) ?? ''}`.trim();
  const clip = post.clipId ? await prisma.clip.findFirst({ where: { id: post.clipId }, select: { title: true, thumbnailKey: true } }) : null;
  const waiting = post.clipId
    ? await prisma.socialPost.findMany({
        where: {
          clipId: post.clipId,
          id: { not: post.id },
          OR: [{ status: { in: ['posting', 'processing'] } }, { status: 'scheduled', scheduledAt: { lte: new Date(Date.now() + 10 * 60_000) } }],
        },
        select: { platform: true },
      })
    : [];
  await notificationService.notify({
    userId: post.userId,
    kind: !published ? 'failed' : draft ? 'draft' : 'published',
    data: {
      postId: post.id,
      clipId: post.clipId,
      platform: post.platform,
      clipTitle: clip?.title || what,
      thumbnailKey: clip?.thumbnailKey,
      url: post.url,
      waiting: waiting.map((p) => p.platform),
    },
    level: published ? NotificationLevel.SUCCESS : NotificationLevel.ERROR,
    title,
    body,
    href: '/post',
  });
  await push(post.userId, {
    title,
    body,
    click: published ? post.url : null,
    tags: [published ? 'white_check_mark' : 'warning'],
    priority: published ? 3 : 4,
  });
}

const optionsOf = (p: { options: unknown }) => (p.options ?? {}) as Record<string, unknown>;

// --- TikTok's cap on unaudited uploads ---------------------------------------

/**
 * TikTok takes 5 uploads to an inbox per 24 hours and answers the sixth with
 * spam_risk_too_many_pending_share. The owner's history shows the window
 * moves: a post goes through again once the oldest of the five is a day old.
 */
export const TIKTOK_INBOX_PER_DAY = 5;
const TIKTOK_FULL = 'spam_risk_too_many_pending_share';
const TIKTOK_WAIT_NOTE = 'TikTok takes 5 videos per 24 hours: this one waits for the next free time.';
const DAY_MS = 24 * 3600_000;
const HOLD_LIMIT_MS = 4 * DAY_MS;

/** When TikTok takes another upload on this account, or null for now. A post with a link was public, not an inbox upload. */
async function tiktokFreeAt(accountId: string, except: string): Promise<Date | null> {
  const since = Date.now() - DAY_MS;
  const rows = await prisma.socialPost.findMany({
    where: { accountId, platform: 'tiktok', status: { in: ['posting', 'processing', 'published'] }, url: null, startedAt: { gte: new Date(since) } },
    select: { id: true, startedAt: true },
  });
  const sent = rows.filter((r) => r.id !== except && r.startedAt && r.startedAt.getTime() > since).map((r) => r.startedAt!.getTime()).sort((a, b) => a - b);
  if (sent.length < TIKTOK_INBOX_PER_DAY) return null;
  // Its upload ended some minutes after it started.
  return new Date(sent[sent.length - TIKTOK_INBOX_PER_DAY]! + DAY_MS + 10 * 60_000);
}

/** Put a post back in the queue for `at`; false when it has waited for days already. */
async function hold(post: { id: string; options: unknown }, from: 'scheduled' | 'posting', at: Date): Promise<boolean> {
  const options = optionsOf(post);
  const since = typeof options.heldSince === 'number' ? options.heldSince : Date.now();
  if (Date.now() - since > HOLD_LIMIT_MS) return false;
  await prisma.socialPost.updateMany({
    where: { id: post.id, status: from },
    data: { status: 'scheduled', scheduledAt: at, startedAt: null, error: TIKTOK_WAIT_NOTE, options: { ...options, heldSince: since } as object },
  });
  return true;
}

/** Upload one claimed post. */
export async function runPost(id: string): Promise<void> {
  const post = await prisma.socialPost.findUnique({ where: { id }, include: { account: true } });
  if (!post) return;
  // On Meta nothing is public before one last call, so a restart until then can start over.
  const options = optionsOf(post);
  const restartable = post.platform === 'instagram' || post.platform === 'facebook';
  const mark = (on: boolean) => prisma.socialPost.update({ where: { id }, data: { options: { ...options, private: on || undefined } as object } });
  try {
    if (restartable) await mark(true);
    if (!post.account) throw new Error('The account was disconnected.');
    if (!isPlatform(post.platform)) throw new Error(`Unknown platform ${post.platform}.`);
    const render = post.renderJobId
      ? await prisma.renderJob.findUnique({ where: { id: post.renderJobId }, select: { outputKey: true, durationSec: true } })
      : null;
    if (!render?.outputKey) throw new Error('The rendered video is gone; render the clip again and post anew.');
    const tokens = await tokensFor(post.account);
    const local = await getStorage().toLocalPath(render.outputKey);
    try {
      const { stat } = await import('node:fs/promises');
      const size = (await stat(local.path)).size;
      const step = await CONNECTORS[post.platform].start(tokens, {
        title: post.title,
        caption: post.platform === 'tiktok' || post.platform === 'facebook' ? withPollLine(post.caption || post.title, cleanPoll(options.poll)) : post.caption,
        hashtags: post.hashtags,
        privacy: post.privacy,
        options,
        file: { path: local.path, size },
        accountExternalId: post.account.externalId,
        accountHandle: post.account.handle,
        durationSec: render.durationSec,
        beforePublic: async () => { if (restartable) await mark(false); },
      });
      const saved = await prisma.socialPost.update({
        where: { id },
        data:
          step.status === 'published'
            ? { status: 'published', externalId: step.externalId, url: step.url, publishedAt: new Date(), error: null }
            : { status: 'processing', externalId: step.externalId, error: null },
      });
      if (saved.status === 'published') await announce(saved);
    } finally {
      await local.cleanup();
    }
  } catch (err) {
    // Uploads made outside ClipForge count too, so TikTok may be full before we think it is.
    if (post.accountId && (err as Error).message?.includes(TIKTOK_FULL)) {
      const at = (await tiktokFreeAt(post.accountId, id)) ?? new Date(Date.now() + 3 * 3600_000);
      if (await hold(post, 'posting', at)) return;
    }
    await fail(id, err, post.accountId);
  }
}

/** Ask the platform about a post it is still processing. */
export async function checkPost(id: string): Promise<void> {
  const post = await prisma.socialPost.findUnique({ where: { id }, include: { account: true } });
  if (!post || post.status !== 'processing' || !post.externalId) return;
  const late = Date.now() - (post.startedAt?.getTime() ?? post.updatedAt.getTime()) > PROCESSING_LIMIT_MS;
  try {
    if (!post.account || !isPlatform(post.platform)) throw new Error('The account was disconnected.');
    const step = await CONNECTORS[post.platform].check(await tokensFor(post.account), {
      externalId: post.externalId,
      accountExternalId: post.account.externalId,
      accountHandle: post.account.handle,
      poll: cleanPoll(optionsOf(post).poll).length > 0,
    });
    if (step.status === 'published') {
      await announce(
        await prisma.socialPost.update({
          where: { id },
          data: {
            status: 'published', externalId: step.externalId, url: step.url, publishedAt: new Date(), error: null,
            ...(step.pollLive === undefined ? {} : { options: { ...optionsOf(post), pollLive: step.pollLive } as object }),
          },
        }),
      );
    } else if (late) {
      throw new Error('The platform was still processing the video after 2 hours. Check the app, then retry if it is not there.');
    }
  } catch (err) {
    // The platform has the video and only the question failed: asked again on
    // the next turn. Failing here would have the owner post it twice.
    if (!late && err instanceof PlatformError && !err.authFailed && (err.status === 0 || err.status === 429 || err.status >= 500)) return;
    await fail(id, err, post.accountId);
  }
}

/** How liking one of our posts went, kept in the post's options: `like` by the account that posted, `fan` by the owner's other one. */
export interface LikeRecord { tries: number; at: string; done: boolean; error: string | null }
const LIKE_TRIES = 3;

/**
 * Like what was just published, where the owner switched it on: the account
 * that posted, then the owner's other account. Apart from the posting itself:
 * a like that fails never touches the post. Not before the video had two
 * minutes to open, and tried again after some more, because a fresh video may
 * not take one yet.
 */
export async function likeNew(): Promise<void> {
  const own = (await everyLikeSetting()).flatMap(({ userId, on }) => Object.entries(on).map(([platform, since]) => ({ userId, platform, since, fan: null as Fan | null })));
  const others = (await readFans(FAN)).filter((f) => f.on).map((f) => ({ userId: f.userId, platform: f.platform as string, since: f.on!, fan: f as Fan | null }));
  for (const { userId, platform, since, fan } of [...own, ...others]) {
    if (!isPlatform(platform) || !LIKE_SCOPES[platform]) continue;
    const from = Math.max(Date.now() - 6 * 3600_000, Date.parse(since));
    const posts = await prisma.socialPost.findMany({ where: { userId, platform, status: 'published', publishedAt: { gte: new Date(from) } }, include: { account: true } });
    for (const post of posts) {
      const last = likeRecord(post.options, fan?.externalId);
      const at = post.publishedAt?.getTime() ?? 0;
      if (!post.account || !post.externalId || at < from || Date.now() - at < LIKE_AFTER_MS) continue;
      if (last && (last.done || last.tries >= LIKE_TRIES || Date.now() - Date.parse(last.at) < 5 * 60_000)) continue;
      await likePost(platform, post, post.account, fan);
    }
  }
}

/** How the like of one account went on a post: the one that posted it, or another by its id. */
export function likeRecord(options: unknown, fanId?: string): LikeRecord | undefined {
  const o = (options ?? {}) as { like?: LikeRecord; fans?: Record<string, LikeRecord> };
  return fanId ? o.fans?.[fanId] : o.like;
}

/** Give one like and keep how it went in the post. Never throws. */
async function likePost(platform: Platform, post: { id: string; options: unknown; externalId: string | null }, account: AccountRow, fan: Fan | null): Promise<LikeRecord> {
  const work = async () => {
    const own = async () => tokensFor(account);
    const target = platform === 'facebook' ? await facebookPost(post.externalId!, account.externalId, await own()) : post.externalId!;
    await like(platform, await (fan ? fanTokens(fan) : own()), target, (fan ?? account).externalId);
  };
  const error = await work().then(() => null, (err: Error) => err.message.slice(0, 300));
  // Several accounts like the same post in a row: what the one before wrote stays.
  const options = optionsOf((await prisma.socialPost.findUnique({ where: { id: post.id }, select: { options: true } })) ?? post);
  const record: LikeRecord = { tries: (likeRecord(options, fan?.externalId)?.tries ?? 0) + 1, at: new Date().toISOString(), done: !error, error };
  const change = fan ? { fans: { ...(options.fans as object | undefined), [fan.externalId]: record } } : { like: record };
  await prisma.socialPost.update({ where: { id: post.id }, data: { options: { ...options, ...change } as object } });
  return record;
}

/** Like the newest post on a network right now, so the owner sees whether it works without waiting for the next one. */
export async function tryLike(userId: string, platform: Platform, fanId?: string) {
  if (!LIKE_SCOPES[platform]) throw errors.validation(`${CONNECTORS[platform].label} does not let apps like videos.`);
  const fan = fanId ? await fanOf(userId, platform, fanId) : null;
  const post = await prisma.socialPost.findFirst({
    where: { userId, platform, status: 'published', externalId: { not: null }, accountId: { not: null }, publishedAt: { lte: new Date(Date.now() - LIKE_AFTER_MS) } },
    orderBy: { publishedAt: 'desc' }, include: { account: true },
  });
  if (!post?.account) throw errors.validation('There is no published post on this network to like yet.');
  const { done, error } = await likePost(platform, post, post.account, fan);
  return { done, error: inPortuguese(error), title: post.title || post.caption.slice(0, 80), url: post.url };
}

/** A round over the newest posts: how far it is, and what went wrong with whom. */
export interface LikeRound { startedAt: string; endedAt: string | null; total: number; done: number; failed: number; /** Liked already before the round. */ before: number; problems: Array<{ platform: Platform; account: string; error: string }> }
const rounds = ((globalThis as unknown as { __likeRounds?: Map<string, LikeRound> }).__likeRounds ??= new Map<string, LikeRound>());
export const likeRound = (userId: string) => rounds.get(userId) ?? null;

/** Seconds between two likes on one network: a burst would run into the networks' limits. */
const LIKE_GAP = [8, 25] as const;
/** After this many refusals in a row an account rests: the next would be refused too. */
const LIKE_GIVE_UP = 2;

/**
 * Like the newest posts of each network with every account that is switched
 * on, those already liked left alone. It answers at once and works in the
 * background, one like at a time on each network; one round at a time.
 */
export async function likeLatest(userId: string, count = 10): Promise<LikeRound> {
  const now = rounds.get(userId);
  if (now && !now.endedAt) return now;
  const round: LikeRound = { startedAt: new Date().toISOString(), endedAt: null, total: 0, done: 0, failed: 0, before: 0, problems: [] };
  // Taken before the first await, so a second press finds it.
  rounds.set(userId, round);
  try {
    const [on, fans] = await Promise.all([likeSettings(userId), readFans(FAN)]);
    const networks = await Promise.all((Object.keys(LIKE_SCOPES) as Platform[]).map(async (platform) => {
      const who: Array<Fan | null> = [...(on[platform] ? [null] : []), ...fans.filter((f) => f.userId === userId && f.platform === platform && f.on)];
      if (!who.length) return { platform, work: [] };
      const posts = await prisma.socialPost.findMany({
        where: { userId, platform, status: 'published', externalId: { not: null }, accountId: { not: null }, publishedAt: { lte: new Date(Date.now() - LIKE_AFTER_MS) } },
        orderBy: { publishedAt: 'desc' }, take: count, include: { account: true },
      });
      const all = posts.flatMap((post) => (post.account ? who.map((fan) => ({ post, account: post.account!, fan })) : []));
      const work = all.filter(({ post, fan }) => !likeRecord(post.options, fan?.externalId)?.done);
      round.before += all.length - work.length;
      round.total += work.length;
      return { platform, work };
    }));
    if (!networks.some((n) => n.work.length)) {
      round.endedAt = new Date().toISOString();
      return round;
    }
    void Promise.all(networks.map(async ({ platform, work }) => {
      const refused = new Map<string, number>();
      let first = true;
      for (const { post, account, fan } of work) {
        const who = (fan ?? account).externalId;
        if ((refused.get(who) ?? 0) >= LIKE_GIVE_UP) { round.failed++; continue; }
        if (!first) await new Promise((r) => setTimeout(r, (LIKE_GAP[0] + Math.random() * (LIKE_GAP[1] - LIKE_GAP[0])) * 1000));
        first = false;
        const { done, error } = await likePost(platform, post, account, fan);
        if (done) { round.done++; refused.delete(who); continue; }
        round.failed++;
        refused.set(who, (refused.get(who) ?? 0) + 1);
        if (!round.problems.some((p) => p.platform === platform && p.account === (fan ?? account).name)) round.problems.push({ platform, account: (fan ?? account).name, error: inPortuguese(error) ?? '' });
      }
    })).catch((err: Error) => console.warn('[social] like round failed:', err.message)).finally(() => { round.endedAt = new Date().toISOString(); });
    return round;
  } catch (err) {
    rounds.delete(userId);
    throw err;
  }
}

/** Run due posts (one at a time: uploads are big) and follow processing ones. */
export function tick(): Promise<void> {
  locks.__socialTick ??= (async () => {
    try {
      for (;;) {
        const due = await prisma.socialPost.findFirst({ where: { status: 'scheduled', scheduledAt: { lte: new Date() } }, orderBy: { scheduledAt: 'asc' } });
        if (!due) break;
        const free = due.platform === 'tiktok' && due.accountId ? await tiktokFreeAt(due.accountId, due.id) : null;
        if (free && (await hold(due, 'scheduled', free))) continue;
        // Claim it: only one process may move it out of "scheduled".
        const { count } = await prisma.socialPost.updateMany({ where: { id: due.id, status: 'scheduled' }, data: { status: 'posting', startedAt: new Date(), error: null } });
        if (count) await runPost(due.id);
      }
      const processing = await prisma.socialPost.findMany({ where: { status: 'processing' }, select: { id: true } });
      for (const p of processing) await checkPost(p.id);
      await likeNew();
    } catch (err) {
      console.warn('[social] tick failed:', (err as Error).message);
    }
  })().finally(() => {
    locks.__socialTick = null;
  });
  return locks.__socialTick;
}

/** Start a tick soon, without waiting for it. */
export function kick(): void {
  setTimeout(() => void tick(), 50);
}

/**
 * Posts left "posting" by a previous process stopped mid-upload (an update of
 * the server does that). Where nothing can have come out yet the post goes
 * again, once. Elsewhere the platform may have the video already: it fails,
 * and the owner can look and retry.
 */
export async function recoverInterruptedPosts(): Promise<void> {
  for (const post of await prisma.socialPost.findMany({ where: { status: 'posting' } })) {
    const options = optionsOf(post);
    if (options.private !== true || options.again === true) continue;
    await prisma.socialPost.updateMany({ where: { id: post.id, status: 'posting' }, data: { status: 'scheduled', startedAt: null, options: { ...options, private: undefined, again: true } as object } });
  }
  await prisma.socialPost.updateMany({
    where: { status: 'posting' },
    data: { status: 'failed', error: 'ClipForge restarted during the upload. Check the platform, then retry if the video is not there.' },
  });
}

let timer: NodeJS.Timeout | null = null;

export function startSocialTicker(intervalMs = 30_000): void {
  if (timer) return;
  void recoverInterruptedPosts()
    .catch(() => {})
    .then(() => tick());
  timer = setInterval(() => void tick(), intervalMs);
  timer.unref?.();
}

export const SOCIAL_PLATFORMS = PLATFORMS;
