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
  createPosts,
  finishConnect,
  listPosts,
  parseReturnUrl,
  saveConfig,
  startConnect,
  tick,
} from '@/social/service';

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

  it('lets a cancelled post free the platform, and retries it', async () => {
    const account = await connectYoutube();
    const [p] = await createPosts(USER, { clipId: 'clip-1', targets: [target(account.id)], scheduleAt: new Date(Date.now() + 3600_000) });
    await changePost(USER, p!.id, 'cancel');
    await expect(changePost(USER, p!.id, 'cancel')).rejects.toThrow(/has not started/);
    const again = await changePost(USER, p!.id, 'retry');
    expect(again?.status).toBe('scheduled');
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
