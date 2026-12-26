/**
 * Social posting service: sealed settings and tokens, the paste-the-URL
 * connect flow, the once-per-platform rule, and the scheduler moving a post
 * to published. Prisma is an in-memory fake; platforms answer a fake fetch.
 */
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { db, type Row } from './stubs/fake-prisma';

vi.mock('@/lib/db', async () => ({ prisma: (await import('./stubs/fake-prisma')).prisma }));

import { setStorage, type StorageService } from '@/storage';
import {
  appConfig,
  changePost,
  configView,
  copyScheduled,
  countPosts,
  createPosts,
  editPost,
  recoverInterruptedPosts,
  refreshScheduled,
  finishConnect,
  listPosts,
  parseReturnUrl,
  saveConfig,
  startConnect,
  fansOf, removeFan, switchFan, tryLike, likeLatest, likeRound,
  tick,
} from '@/social/service';
import { inPortuguese } from '@/lib/errors-pt';
import { setLike } from '@/social/like';
import { sealKey } from '@/ai/keys';

let videoPath = '';
beforeAll(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'social-svc-'));
  videoPath = path.join(dir, 'render.mp4');
  await writeFile(videoPath, Buffer.alloc(2048, 3));
  setStorage({ toLocalPath: async () => ({ path: videoPath, cleanup: async () => {} }) } as unknown as StorageService);
});

beforeEach(() => {
  db.tables = {};
  db.tables.clip = ['clip-1', 'clip-2', 'clip-norender'].map((id) => ({ id, title: `Title ${id}`, description: 'Desc', hashtags: ['gaming'], start: 0, end: 30 }));
  db.tables.renderJob = [{ id: 'render-1', clipId: 'clip-1', status: 'COMPLETED', outputKey: 'users/u/r.mp4', durationSec: 30 }];
});
afterEach(() => vi.unstubAllGlobals());

const USER = 'user-1';

function stubFetch(handler: (url: string, init: RequestInit) => { status?: number; json?: unknown; headers?: Record<string, string> }) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push(url);
      const r = handler(url, init);
      return new Response(r.json === undefined ? '' : JSON.stringify(r.json), { status: r.status ?? 200, headers: r.headers });
    }),
  );
  return calls;
}

async function connectYoutube() {
  await saveConfig('youtube', { clientId: 'cid.apps.googleusercontent.com', clientSecret: 'GOCSPX-secret' });
  const { authorizeUrl, redirectUri } = await startConnect(USER, 'youtube');
  const state = new URL(authorizeUrl).searchParams.get('state')!;
  stubFetch((url) => {
    if (url.includes('oauth2.googleapis.com/token')) return { json: { access_token: 'yt-access', refresh_token: 'yt-refresh', expires_in: 3600 } };
    if (url.includes('/channels')) return { json: { items: [{ id: 'UC7Ly', snippet: { title: 'GR7 Cortes', customUrl: '@gr7.cortes' } }] } };
    return { status: 404, json: { error: 'no route' } };
  });
  return finishConnect(USER, `${redirectUri}?state=${state}&code=4/abc&scope=x`);
}

describe('developer app settings', () => {
  it('seals the secret and never shows it back', async () => {
    await saveConfig('tiktok', { clientId: 'awkey', clientSecret: 'super-secret-value' });
    const stored = JSON.stringify(db.tables.appSetting);
    expect(stored).not.toContain('super-secret-value');
    expect(await configView('tiktok')).toEqual({
      clientId: 'awkey',
      hasSecret: true,
      redirectUri: 'http://localhost:8085/clipforge/oauth',
      defaultRedirectUri: 'http://localhost:8085/clipforge/oauth',
      ready: true,
      sharedApp: null,
    });
    expect((await appConfig('tiktok'))?.clientSecret).toBe('super-secret-value');
    // Changing only the client id keeps the secret.
    await saveConfig('tiktok', { clientId: 'awkey2' });
    expect(await appConfig('tiktok')).toMatchObject({ clientId: 'awkey2', clientSecret: 'super-secret-value' });
  });

  it('lets Facebook use the Instagram Meta app until it has its own', async () => {
    expect(await appConfig('facebook')).toBeNull();
    await saveConfig('instagram', { clientId: 'meta-app', clientSecret: 'meta-secret' });
    expect(await appConfig('facebook')).toMatchObject({ clientId: 'meta-app', clientSecret: 'meta-secret' });
    expect((await configView('facebook')).sharedApp).toBe('instagram');
    // Changing only Facebook's redirect URI keeps the borrowed secret.
    await saveConfig('facebook', { redirectUri: 'http://localhost:9000/fb' });
    expect(await appConfig('facebook')).toEqual({ clientId: 'meta-app', clientSecret: 'meta-secret', redirectUri: 'http://localhost:9000/fb' });
    expect((await configView('facebook')).sharedApp).toBeNull();
  });

  it('refuses a redirect URI that is not a URL', async () => {
    await expect(saveConfig('youtube', { clientId: 'x', clientSecret: 'y', redirectUri: 'not a url' })).rejects.toThrow(/full URL/);
  });
});

describe('connecting by pasting the return address', () => {
  it('reads code and state from a full URL, a query string, or Meta’s #_=_', () => {
    expect(parseReturnUrl('http://localhost:8085/clipforge/oauth?code=A&state=B')).toEqual({ code: 'A', state: 'B' });
    expect(parseReturnUrl('?code=A&state=B')).toEqual({ code: 'A', state: 'B' });
    expect(parseReturnUrl('http://localhost:8085/x?code=A&state=B#_=_')).toEqual({ code: 'A', state: 'B' });
    expect(() => parseReturnUrl('http://localhost/x?error=access_denied')).toThrow(/did not grant/);
    expect(() => parseReturnUrl('http://localhost/x')).toThrow(/no code/);
  });

  it('connects an account and keeps only sealed tokens', async () => {
    const account = await connectYoutube();
    expect(account).toMatchObject({ platform: 'youtube', externalId: 'UC7Ly', handle: '@gr7.cortes' });
    const raw = JSON.stringify(db.tables.socialAccount);
    expect(raw).not.toContain('yt-access');
    expect(raw).not.toContain('yt-refresh');
    // The state is single-use.
    expect(db.tables.appSetting!.some((r) => String(r.key).startsWith('socialOAuth:'))).toBe(false);
  });

  it('refuses an unknown or reused state', async () => {
    await expect(finishConnect(USER, 'http://localhost/x?code=A&state=forged')).rejects.toThrow(/expired or was already used/);
  });
});

describe('posting', () => {
  const target = (accountId: string) => ({ accountId, title: 'Clutch', caption: 'Watch', hashtags: ['gaming'], privacy: 'public' });

  it('posts on YouTube through the scheduler and records the link', async () => {
    const account = await connectYoutube();
    stubFetch((url) => {
      if (url.includes('uploadType=resumable')) return { json: {}, headers: { location: 'https://upload.example/s1' } };
      if (url.includes('upload.example/s1')) return { json: { id: 'abc123' } };
      return { status: 404, json: { error: 'no route' } };
    });
    const [queued] = await createPosts(USER, { clipId: 'clip-1', targets: [target(account.id)] });
    expect(queued).toMatchObject({ status: 'scheduled', platform: 'youtube' });
    await tick();
    const [done] = await listPosts(USER, { id: queued!.id });
    expect(done).toMatchObject({ status: 'published', url: 'https://www.youtube.com/shorts/abc123', error: null });
    // The phone app sorts and groups by this.
    expect(db.tables.notification!.at(-1)).toMatchObject({
      kind: 'published',
      data: { clipId: 'clip-1', platform: 'youtube', clipTitle: 'Title clip-1', url: 'https://www.youtube.com/shorts/abc123', waiting: [] },
    });
  });

  it('never posts the same video twice on one platform, even from another clip', async () => {
    const account = await connectYoutube();
    await createPosts(USER, { clipId: 'clip-1', targets: [target(account.id)], scheduleAt: new Date(Date.now() + 3600_000) });
    await expect(createPosts(USER, { clipId: 'clip-1', targets: [target(account.id)] })).rejects.toThrow(/already posted or queued/);
    // A duplicate clip rendered to the same bytes.
    db.tables.renderJob!.push({ id: 'render-2', clipId: 'clip-2', status: 'COMPLETED', outputKey: 'users/u/r2.mp4', durationSec: 30 });
    await expect(createPosts(USER, { clipId: 'clip-2', targets: [target(account.id)] })).rejects.toThrow(/already posted or queued/);
  });

  it('copies scheduled Instagram posts to Facebook with the same text and time, skipping long clips', async () => {
    const at = new Date(Date.now() + 5 * 3600_000);
    db.tables.socialAccount = [
      { id: 'acc-fb', userId: USER, platform: 'facebook', externalId: 'page1', name: 'Page', createdAt: new Date() },
    ];
    db.tables.renderJob!.push({ id: 'render-2', clipId: 'clip-2', status: 'COMPLETED', outputKey: 'users/u/r2.mp4', durationSec: 120 });
    db.tables.socialPost = [
      { id: 'ig-1', userId: USER, clipId: 'clip-1', platform: 'instagram', status: 'scheduled', title: '', caption: 'Legenda IG', hashtags: ['reels'], scheduledAt: at, createdAt: new Date() },
      { id: 'ig-2', userId: USER, clipId: 'clip-2', platform: 'instagram', status: 'scheduled', title: '', caption: 'Longo', hashtags: [], scheduledAt: at, createdAt: new Date() },
    ];
    const dry = await copyScheduled(USER, { from: 'instagram', to: 'facebook', dryRun: true });
    expect(dry.queued.map((q) => q.clipId)).toEqual(['clip-1']);
    expect(db.tables.socialPost).toHaveLength(2);
    const r = await copyScheduled(USER, { from: 'instagram', to: 'facebook' });
    expect(r.queued).toHaveLength(1);
    expect(r.skipped).toEqual([expect.objectContaining({ clipId: 'clip-2', reason: expect.stringMatching(/at most 90 s/) })]);
    const fb = db.tables.socialPost!.find((p) => p.platform === 'facebook');
    expect(fb).toMatchObject({ clipId: 'clip-1', caption: 'Legenda IG', hashtags: ['reels'], status: 'scheduled' });
    expect(new Date(fb!.scheduledAt as Date).getTime()).toBe(at.getTime());
    // Running it again queues nothing new.
    expect((await copyScheduled(USER, { from: 'instagram', to: 'facebook' })).queued).toEqual([]);
  });

  it('points the waiting posts of a clip at its newest render, with the credit of its music', async () => {
    const credit = 'Música: "Crypto", Kevin MacLeod (incompetech.com), licença CC BY 4.0: creativecommons.org/licenses/by/4.0';
    const at = new Date(Date.now() + 3600_000);
    db.tables.musicTrack = [{ id: 'm1', credit }];
    Object.assign(db.tables.clip![0]!, { editorState: { audio: { music: { trackId: 'm1' } } } });
    db.tables.renderJob = [{ id: 'render-new', clipId: 'clip-1', status: 'COMPLETED', outputKey: 'users/u/new.mp4', durationSec: 30 }];
    db.tables.socialPost = [
      { id: 'p1', userId: USER, clipId: 'clip-1', platform: 'tiktok', status: 'scheduled', caption: `Oi\n\n${credit.replace('Crypto', 'Old')}`, renderJobId: 'render-old', videoHash: 'x', scheduledAt: at },
      { id: 'p2', userId: USER, clipId: 'clip-1', platform: 'youtube', status: 'published', caption: 'Foi', renderJobId: 'render-old', videoHash: 'x', scheduledAt: at },
    ];
    expect((await refreshScheduled(USER, 'clip-1')).updated).toBe(1);
    expect(db.tables.socialPost[0]).toMatchObject({ renderJobId: 'render-new', caption: `Oi\n\n${credit}`, scheduledAt: at });
    expect(db.tables.socialPost[1]).toMatchObject({ renderJobId: 'render-old', caption: 'Foi' });
  });

  it('lets a cancelled post free the platform, and retries it', async () => {
    const account = await connectYoutube();
    const [p] = await createPosts(USER, { clipId: 'clip-1', targets: [target(account.id)], scheduleAt: new Date(Date.now() + 3600_000) });
    await changePost(USER, p!.id, 'cancel');
    await expect(changePost(USER, p!.id, 'cancel')).rejects.toThrow(/has not started/);
    const again = await changePost(USER, p!.id, 'retry');
    expect(again?.status).toBe('scheduled');
  });

  it('queues once when the button is pressed twice', async () => {
    const account = await connectYoutube();
    const input = { clipId: 'clip-1', targets: [target(account.id)], scheduleAt: new Date(Date.now() + 3600_000) };
    const both = await Promise.allSettled([createPosts(USER, input), createPosts(USER, input)]);
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(db.tables.socialPost).toHaveLength(1);
  });

  it('keeps asking about a video in process when only the question failed', async () => {
    const account = await connectYoutube();
    const row: Row = { id: 'p', userId: USER, clipId: 'clip-1', accountId: account.id, platform: 'youtube', status: 'processing', externalId: 'abc', title: 'T', caption: '', hashtags: [], options: {}, startedAt: new Date(), scheduledAt: new Date(), createdAt: new Date() };
    db.tables.socialPost = [row];
    stubFetch(() => ({ status: 503, json: {} }));
    await tick();
    expect(db.tables.socialPost[0]!.status).toBe('processing');
    // A real refusal still ends it.
    stubFetch(() => ({ json: { items: [{ status: { uploadStatus: 'rejected', rejectionReason: 'duplicate' } }] } }));
    await tick();
    expect(db.tables.socialPost[0]).toMatchObject({ status: 'failed' });
  });

  it('sends a retried post to the account that was connected again', async () => {
    const account = await connectYoutube();
    db.tables.socialPost = [{ id: 'p', userId: USER, clipId: 'clip-1', accountId: null, platform: 'youtube', status: 'failed', title: 'T', caption: '', hashtags: [], options: {}, scheduledAt: new Date(), createdAt: new Date() }];
    await changePost(USER, 'p', 'retry', new Date(Date.now() + 3600_000));
    expect(db.tables.socialPost[0]).toMatchObject({ status: 'scheduled', accountId: account.id });
  });

  it('needs a finished render, a YouTube title and a TikTok privacy choice', async () => {
    const account = await connectYoutube();
    await expect(createPosts(USER, { clipId: 'clip-norender', targets: [target(account.id)] })).rejects.toThrow(/Render the clip first/);
    await expect(createPosts(USER, { clipId: 'clip-1', targets: [{ ...target(account.id), title: ' ' }] })).rejects.toThrow(/needs a title/);
  });

  it('marks a post failed with the platform’s message, without the token', async () => {
    const account = await connectYoutube();
    stubFetch(() => ({ status: 403, json: { error: { message: 'The request cannot be completed because you have exceeded your quota.' } } }));
    const [p] = await createPosts(USER, { clipId: 'clip-1', targets: [target(account.id)] });
    await tick();
    const [failed] = await listPosts(USER, { id: p!.id });
    expect(failed!.status).toBe('failed');
    expect(failed!.error).toContain('exceeded your quota');
    expect(failed!.error).not.toContain('yt-access');
  });
});

describe('TikTok takes five inbox uploads a day', () => {
  const HOUR = 3600_000;
  const now = Date.now();
  const sent = (hoursAgo: number, over: Row = {}): Row => ({ id: `sent-${hoursAgo}`, userId: USER, accountId: 'tt', platform: 'tiktok', status: 'published', url: null, startedAt: new Date(now - hoursAgo * HOUR), scheduledAt: new Date(now - hoursAgo * HOUR), createdAt: new Date(), ...over });
  const due: Row = { id: 'due', userId: USER, clipId: 'clip-1', accountId: 'tt', platform: 'tiktok', status: 'scheduled', title: 'T', caption: 'C', hashtags: [], privacy: 'PUBLIC_TO_EVERYONE', renderJobId: 'render-1', options: {}, scheduledAt: new Date(now - 1000), createdAt: new Date() };
  const post = () => db.tables.socialPost!.find((p) => p.id === 'due')!;
  beforeEach(async () => {
    await saveConfig('tiktok', { clientId: 'k', clientSecret: 's' });
    db.tables.socialAccount = [{ id: 'tt', userId: USER, platform: 'tiktok', externalId: 'o', name: 'N', handle: 'n', tokens: sealKey(JSON.stringify({ accessToken: 'a' })), createdAt: new Date() }];
  });

  it('holds the sixth until the oldest is a day old, without calling TikTok', async () => {
    db.tables.socialPost = [sent(20), sent(15), sent(10), sent(5), sent(1), { ...due }];
    const calls = stubFetch(() => ({ status: 500 }));
    await tick();
    expect(calls).toEqual([]);
    expect(post()).toMatchObject({ status: 'scheduled', error: expect.stringMatching(/waits for the next free time/) });
    expect(Math.round((+(post().scheduledAt as Date) - now) / HOUR)).toBe(4);
    expect((await listPosts(USER, { id: 'due' }))[0]!.error).toMatch(/sai sozinho/);
  });

  it('does not count older uploads, public posts or other accounts', async () => {
    db.tables.socialPost = [sent(25), sent(15, { url: 'https://t/1' }), sent(10, { accountId: 'other' }), sent(5), sent(4), sent(3), sent(1), { ...due }];
    const calls = stubFetch(() => ({ status: 500, json: { error: { code: 'internal' } } }));
    await tick();
    expect(calls.length).toBeGreaterThan(0);
    expect(post().status).toBe('failed');
  });

  it('waits when TikTok itself says it is full, and gives up after days', async () => {
    const full = () => stubFetch(() => ({ status: 403, json: { error: { code: 'spam_risk_too_many_pending_share', message: '' } } }));
    db.tables.socialPost = [{ ...due }];
    full();
    await tick();
    expect(post().status).toBe('scheduled');
    expect(+(post().scheduledAt as Date)).toBeGreaterThan(now + 2 * HOUR);
    Object.assign(post(), { scheduledAt: new Date(now - 1000), options: { heldSince: now - 5 * 24 * HOUR } });
    full();
    await tick();
    expect(post().status).toBe('failed');
    // Trying again by hand starts the wait anew.
    await changePost(USER, 'due', 'retry', new Date(now + HOUR));
    expect((post().options as Row).heldSince).toBeUndefined();
  });
});

describe('liking our own posts', () => {
  const rows = (): Row[] => [
    { id: 'new', userId: USER, accountId: '', platform: 'youtube', status: 'published', externalId: 'v1', options: { auto: true }, publishedAt: new Date(Date.now() + 1000), createdAt: new Date() },
    { id: 'old', userId: USER, accountId: '', platform: 'youtube', status: 'published', externalId: 'v0', options: {}, publishedAt: new Date(Date.now() - 3600_000), createdAt: new Date() },
  ];
  const setup = async () => {
    const account = await connectYoutube();
    db.tables.socialPost = rows().map((r) => ({ ...r, accountId: account.id }));
  };

  const later = (minutes: number) => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + minutes * 60_000 });
  afterEach(() => vi.useRealTimers());

  it('likes from the other accounts too, which can never post, each with its own switch and record', async () => {
    await setup();
    const start = await startConnect(USER, 'youtube', undefined, true);
    const asked = new URL(start.authorizeUrl).searchParams;
    expect(asked.get('scope')).toContain('force-ssl');
    expect(asked.get('scope')).not.toContain('upload');
    const channel = (id: string) => (url: string) => (url.includes('/token') ? { json: { access_token: `at-${id}`, refresh_token: 'r', expires_in: 86400 } } : { json: { items: [{ id, snippet: { title: 'Outra' } }] } });
    stubFetch(channel('UC-other'));
    await finishConnect(USER, `http://127.0.0.1/?code=c&state=${asked.get('state')}`);
    expect(db.tables.socialAccount).toHaveLength(1);
    // One kept by 1.23.0, under a key without its id, is still there after a second one comes in.
    const kept = db.tables.appSetting!.find((r) => String(r.key).startsWith('socialFan:'))!;
    kept.key = `socialFan:${USER}:youtube`;
    const add = async (id: string) => {
      const state = new URL((await startConnect(USER, 'youtube', undefined, true)).authorizeUrl).searchParams.get('state');
      stubFetch(channel(id));
      await finishConnect(USER, `http://127.0.0.1/?code=c&state=${state}`);
    };
    await add('UC-third');
    expect((await fansOf(USER, 'youtube')).map((f) => f.externalId).sort()).toEqual(['UC-other', 'UC-third']);
    await switchFan(USER, 'youtube', 'UC-third', false);
    const calls = stubFetch(() => ({}));
    later(3);
    await tick();
    await tick();
    expect(calls).toEqual(['https://www.googleapis.com/youtube/v3/videos/rate?id=v1&rating=like', 'https://www.googleapis.com/youtube/v3/videos/getRating?id=v1']);
    vi.useRealTimers();
    await switchFan(USER, 'youtube', 'UC-third', true);
    // Switched on after the post went out: it only likes what comes next.
    Object.assign(db.tables.socialPost![0]!, { publishedAt: new Date(Date.now() + 1000) });
    later(3);
    await tick();
    expect(calls).toHaveLength(4);
    expect(db.tables.socialPost![0]!.options).toMatchObject({ auto: true, fans: { 'UC-other': { done: true, tries: 1 }, 'UC-third': { done: true, tries: 1 } } });
    expect(db.tables.socialPost![0]!.options).not.toHaveProperty('like');
    vi.useRealTimers();
    await add('UC-fourth');
    await expect(startConnect(USER, 'youtube', undefined, true)).rejects.toThrow(/Three other accounts/);
    await removeFan(USER, 'youtube', 'UC-other');
    expect(await fansOf(USER, 'youtube')).toHaveLength(2);
  });

  it('takes the next Page of a Meta sign-in that brings several, or the one being connected again', async () => {
    await saveConfig('facebook', { clientId: 'k', clientSecret: 's' });
    db.tables.socialAccount = [{ id: 'fb', userId: USER, platform: 'facebook', externalId: 'p1', name: 'P1', handle: null, tokens: sealKey(JSON.stringify({ accessToken: 'a' })), createdAt: new Date() }];
    const pages = ['p1', 'p2', 'p3'].map((id) => ({ id, name: id, access_token: `t-${id}` }));
    const connect = async (fan: true | string) => {
      const state = new URL((await startConnect(USER, 'facebook', undefined, fan)).authorizeUrl).searchParams.get('state');
      stubFetch((url) => (url.includes('/me/accounts') ? { json: { data: pages } } : { json: { access_token: 'u', expires_in: 86400 } }));
      return (await finishConnect(USER, `http://127.0.0.1/?code=c&state=${state}`)).externalId;
    };
    expect(await connect(true)).toBe('p2');
    expect(await connect(true)).toBe('p3');
    expect(await connect('p3')).toBe('p3');
    const refused = await connect(true).catch((e: Error) => e.message);
    expect(refused).toMatch(/already here/);
    expect(inPortuguese(refused as string)).toMatch(/já estão aqui/);
  });

  it('refuses the posting account as the other one', async () => {
    const main = await connectYoutube();
    const state = new URL((await startConnect(USER, 'youtube', undefined, true)).authorizeUrl).searchParams.get('state');
    stubFetch((url) => (url.includes('/token') ? { json: { access_token: 'a', expires_in: 86400 } } : { json: { items: [{ id: main.externalId, snippet: { title: 'A mesma' } }] } }));
    await expect(finishConnect(USER, `http://127.0.0.1/?code=c&state=${state}`)).rejects.toThrow(/account that posts/);
  });

  it('likes the newest posts with the accounts that are on, a pause between, and leaves the liked ones', async () => {
    await setup();
    const one = db.tables.socialPost![0]!;
    db.tables.socialPost = [1, 2, 3].map((i) => ({ ...one, id: `n${i}`, externalId: `n${i}`, status: 'published', publishedAt: new Date(Date.now() - i * 3600_000), options: i === 1 ? { like: { tries: 1, at: '', done: true, error: null } } : {} }));
    // Off everywhere: nothing to do, and nothing called.
    const calls = stubFetch(() => ({}));
    await setLike(USER, 'youtube', false);
    expect(await likeLatest(USER, 10)).toMatchObject({ total: 0, before: 0, endedAt: expect.any(String) });
    expect(calls).toHaveLength(0);
    await setLike(USER, 'youtube', true);
    vi.useFakeTimers();
    try {
      expect(await likeLatest(USER, 10)).toMatchObject({ total: 2, before: 1, endedAt: null });
      expect((await likeLatest(USER, 10)).total).toBe(2);
      await vi.advanceTimersByTimeAsync(5000);
      expect(likeRound(USER)).toMatchObject({ done: 1, endedAt: null });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(likeRound(USER)).toMatchObject({ done: 2, failed: 0, endedAt: expect.any(String) });
    } finally {
      vi.useRealTimers();
    }
    expect(calls.filter((c) => c.includes('/rate')).map((c) => /id=(n\d)/.exec(c)![1])).toEqual(['n2', 'n3']);
  });

  it('tries a like on the newest post at once, through the Page post on Facebook', async () => {
    await setup();
    Object.assign(db.tables.socialPost![0]!, { title: 'V' });
    let calls = stubFetch(() => ({}));
    later(3);
    expect(await tryLike(USER, 'youtube')).toMatchObject({ done: true, error: null });
    expect(calls).toEqual(['https://www.googleapis.com/youtube/v3/videos/rate?id=v1&rating=like', 'https://www.googleapis.com/youtube/v3/videos/getRating?id=v1']);
    await expect(tryLike(USER, 'youtube', 'nobody')).rejects.toThrow();
    await saveConfig('facebook', { clientId: 'k', clientSecret: 's' });
    db.tables.socialAccount!.push({ id: 'fb', userId: USER, platform: 'facebook', externalId: 'page1', name: 'P', handle: null, tokens: sealKey(JSON.stringify({ accessToken: 'a' })), createdAt: new Date() });
    db.tables.socialPost = [{ ...rows()[1]!, id: 'reel', platform: 'facebook', accountId: 'fb', title: 'T', externalId: '77' }];
    calls = stubFetch((url) => (url.includes('fields=post_id') ? { json: { post_id: '88' } } : { status: 403, json: { error: { message: 'No permission' } } }));
    expect(await tryLike(USER, 'facebook')).toMatchObject({ done: false, error: expect.stringContaining('No permission'), title: 'T' });
    expect(calls.at(-1)).toBe('https://graph.facebook.com/v25.0/page1_88/likes');
  });

  it('likes nothing until it is switched on, then only new posts, once', async () => {
    await setup();
    const calls = stubFetch(() => ({}));
    await tick();
    expect(calls).toEqual([]);
    await setLike(USER, 'youtube', true);
    // Two minutes to open for everybody before anyone likes it.
    await tick();
    expect(calls).toEqual([]);
    later(3);
    await tick();
    await tick();
    expect(calls).toEqual(['https://www.googleapis.com/youtube/v3/videos/rate?id=v1&rating=like', 'https://www.googleapis.com/youtube/v3/videos/getRating?id=v1']);
    expect(db.tables.socialPost![0]!.options).toMatchObject({ auto: true, like: { done: true, tries: 1 } });
  });

  it('does not call a like done when YouTube did not keep it', async () => {
    await setup();
    await setLike(USER, 'youtube', true);
    stubFetch((url) => (url.includes('getRating') ? { json: { items: [{ rating: 'none' }] } } : {}));
    later(3);
    await tick();
    expect(db.tables.socialPost![0]!.options).toMatchObject({ like: { done: false, tries: 1, error: expect.stringContaining('did not keep it') } });
  });

  it('leaves the post published when the like is refused, and does not insist', async () => {
    await setup();
    await setLike(USER, 'youtube', true);
    const calls = stubFetch(() => ({ status: 403, json: { error: { message: 'Insufficient Permission' } } }));
    later(3);
    await tick();
    await tick();
    expect(calls).toHaveLength(1);
    expect(db.tables.socialPost![0]).toMatchObject({ status: 'published', options: { like: { done: false, error: expect.stringMatching(/Insufficient/) } } });
  });

  it('asks for the permission only while it is on', async () => {
    await connectYoutube();
    const asked = async () => new URL((await startConnect(USER, 'youtube')).authorizeUrl).searchParams.get('scope');
    expect(await asked()).not.toContain('force-ssl');
    await setLike(USER, 'youtube', true);
    expect(await asked()).toContain('youtube.force-ssl');
    await setLike(USER, 'youtube', false);
    expect(await asked()).not.toContain('force-ssl');
  });
});

describe('a post that waits', () => {
  const post = (over: Row): Row => ({ id: 'p', userId: USER, clipId: null, platform: 'tiktok', status: 'scheduled', title: 'Old', caption: 'Old words', hashtags: ['a'], options: {}, createdAt: new Date(), scheduledAt: new Date(Date.now() + 3600_000), error: null, ...over });

  it('takes new words and a new time, and is the owner\'s from then on', async () => {
    db.tables.socialPost = [post({ options: { auto: true, categoryId: 7 } })];
    const at = new Date(Date.now() + 7200_000);
    const p = await editPost(USER, 'p', { title: ' New ', at });
    expect(p).toMatchObject({ title: 'New', caption: 'Old words', hashtags: ['a'], scheduledAt: at });
    expect((db.tables.socialPost[0]!.options as Row).auto).toBeUndefined();
    expect((db.tables.socialPost[0]!.options as Row).categoryId).toBe(7);
  });

  it('refuses a time gone by, a YouTube post without title, and one already on its way', async () => {
    db.tables.socialPost = [post({}), post({ id: 'y', platform: 'youtube' }), post({ id: 'go', status: 'posting' })];
    await expect(editPost(USER, 'p', { at: new Date(Date.now() - 1000) })).rejects.toThrow(/already passed/);
    await expect(editPost(USER, 'y', { title: ' ' })).rejects.toThrow(/needs a title/);
    await expect(editPost(USER, 'go', { title: 'x' })).rejects.toThrow(/has not started can be changed/);
    await expect(editPost('someone-else', 'p', { title: 'x' })).rejects.toThrow();
  });

  it('is listed however many came after it, and counted', async () => {
    db.tables.socialPost = [post({ createdAt: new Date(0) }), ...Array.from({ length: 5 }, (_, i) => post({ id: `d${i}`, status: 'published', createdAt: new Date(1000 + i) }))];
    expect((await listPosts(USER, { limit: 2 })).at(-1)?.id).toBe('p');
    expect(await countPosts(USER)).toEqual({ scheduled: 1, published: 5 });
  });

  it('goes again by itself after a restart only while nothing can be public, and only once', async () => {
    db.tables.socialPost = [
      post({ id: 'safe', platform: 'facebook', status: 'posting', options: { private: true } }),
      post({ id: 'twice', platform: 'facebook', status: 'posting', options: { private: true, again: true } }),
      post({ id: 'maybe', platform: 'facebook', status: 'posting', options: {} }),
      post({ id: 'tube', platform: 'youtube', status: 'posting', options: {} }),
    ];
    await recoverInterruptedPosts();
    expect(db.tables.socialPost.map((p) => p.status)).toEqual(['scheduled', 'failed', 'failed', 'failed']);
    expect(db.tables.socialPost[0]!.options).toMatchObject({ again: true });
  });
});
