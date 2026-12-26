/** Social posting connectors: the pure helpers and each platform's API calls, against a fake fetch. */
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { captionWithTags, hashtagLine, type PostInput } from '@/social/types';
import { challengeS256, challengeS256Hex, newVerifier } from '@/social/pkce';
import { PlatformError, platformMessage, request } from '@/social/http';
import { youtube, youtubeTags } from '@/social/youtube';
import { tiktok, tiktokChunks, tiktokPrivacy } from '@/social/tiktok';
import { instagram } from '@/social/instagram';

const MB = 1024 * 1024;

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | Uint8Array | undefined;
}

/** Answer fetches from a list of [url test, response] in order of matching. */
function fakeFetch(routes: Array<[RegExp, (c: Call) => { status?: number; json?: unknown; headers?: Record<string, string> }]>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const call: Call = {
        url,
        method: init.method ?? 'GET',
        headers: (init.headers ?? {}) as Record<string, string>,
        body: init.body as string | Uint8Array | undefined,
      };
      calls.push(call);
      const route = routes.find(([re]) => re.test(url));
      if (!route) return new Response('{"error":{"message":"no route"}}', { status: 404 });
      const r = route[1](call);
      return new Response(r.json === undefined ? '' : JSON.stringify(r.json), { status: r.status ?? 200, headers: r.headers });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

let file: { path: string; size: number };
beforeAll(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'social-'));
  const p = path.join(dir, 'clip.mp4');
  await writeFile(p, Buffer.alloc(1000, 7));
  file = { path: p, size: 1000 };
});

const post = (o: Partial<PostInput> = {}): PostInput => ({
  title: 'Insane clutch',
  caption: 'Watch till the end',
  hashtags: ['#gaming', 'shorts'],
  privacy: 'public',
  options: {},
  file,
  accountExternalId: 'acct-1',
  accountHandle: 'gr7.cortes',
  durationSec: 42,
  ...o,
});

const tokens = { accessToken: 'SECRET-ACCESS-TOKEN', refreshToken: 'SECRET-REFRESH', expiresAt: Date.now() + 3600_000 };
const cfg = { clientId: 'cid', clientSecret: 'csecret', redirectUri: 'http://127.0.0.1:8085/clipforge/oauth' };

describe('text helpers', () => {
  it('writes hashtags once each with a single #', () => {
    expect(hashtagLine(['#a', 'b', '##c', ' ', 'two words'])).toBe('#a #b #c #twowords');
    expect(captionWithTags('Hello', ['x'])).toBe('Hello\n\n#x');
    expect(captionWithTags('', [])).toBe('');
    expect(captionWithTags('Você sabia?. Comenta... ok', [])).toBe('Você sabia? Comenta... ok');
  });

  it('keeps YouTube tags under 500 characters, without #', () => {
    expect(youtubeTags(['#gaming', '<bad>'])).toEqual(['gaming', 'bad']);
    const many = youtubeTags(Array.from({ length: 100 }, (_, i) => `tag-number-${i}`));
    expect(many.join(',').length).toBeLessThanOrEqual(500);
    expect(many.length).toBeGreaterThan(10);
  });
});

describe('PKCE', () => {
  it('makes RFC 7636 verifiers and both challenge encodings', () => {
    const v = newVerifier();
    expect(v).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    // RFC 7636 appendix B.
    expect(challengeS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(challengeS256Hex(v)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('http errors', () => {
  it('reads Google, TikTok and Meta error shapes, and treats TikTok "ok" as success', () => {
    expect(platformMessage({ error: 'invalid_grant', error_description: 'Bad Request' })).toBe('invalid_grant: Bad Request');
    expect(platformMessage({ error: { code: 'ok', message: '' } })).toBeNull();
    expect(platformMessage({ success: true, message: 'Upload Successful.' })).toBeNull();
    expect(platformMessage({ error: { code: 'spam_risk_too_many_posts', message: 'Too many posts' } })).toBe('Too many posts (spam_risk_too_many_posts)');
    expect(
      platformMessage({
        debug_info: { retriable: false, type: 'ProcessingFailedError', message: '{"success":false,"error":{"message":"Partial request"}}' },
      }),
    ).toBe('ProcessingFailedError: Partial request');
    expect(platformMessage({ error: { message: 'Invalid OAuth access token.', code: 190 } })).toBe('Invalid OAuth access token.');
  });

  it('never puts the URL (and the token in its query) in the error', async () => {
    fakeFetch([[/graph/, () => ({ status: 400, json: { error: { message: 'Bad thing', code: 190 } } })]]);
    const err = (await request('https://graph.facebook.com/v21.0/me?access_token=SECRET-ACCESS-TOKEN').catch((e: unknown) => e)) as PlatformError;
    expect(err).toBeInstanceOf(PlatformError);
    expect(err.message).toBe('graph.facebook.com: Bad thing');
    expect(err.message).not.toContain('SECRET');
    expect(err.authFailed).toBe(true);
  });
});

describe('YouTube', () => {
  it('asks for offline access with PKCE', () => {
    const url = new URL(youtube.authorizeUrl(cfg, { state: 'st', verifier: 'v'.repeat(43) }));
    expect(url.host).toBe('accounts.google.com');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe(cfg.redirectUri);
    expect(url.searchParams.get('scope')).toContain('youtube.upload');
  });

  it('uploads with a resumable session and returns the Shorts link', async () => {
    const calls = fakeFetch([
      [/upload\/youtube.*uploadType=resumable/, () => ({ json: {}, headers: { location: 'https://upload.example/session-1' } })],
      [/session-1/, () => ({ json: { id: 'vid123' } })],
    ]);
    const r = await youtube.start(tokens, post({ privacy: 'unlisted', options: { categoryId: '24' } }));
    expect(r).toEqual({ status: 'published', externalId: 'vid123', url: 'https://www.youtube.com/shorts/vid123' });
    const meta = JSON.parse(calls[0]!.body as string);
    expect(meta.snippet).toMatchObject({ title: 'Insane clutch', categoryId: '24', tags: ['gaming', 'shorts'] });
    expect(meta.snippet.description).toBe('Watch till the end\n\n#gaming #shorts');
    expect(meta.status).toMatchObject({ privacyStatus: 'unlisted', selfDeclaredMadeForKids: false });
    expect(calls[0]!.headers['x-upload-content-length']).toBe('1000');
    expect(calls[1]!.method).toBe('PUT');
    expect((calls[1]!.body as Uint8Array).byteLength).toBe(1000);
  });

  it('refreshes only a token about to expire', async () => {
    expect(await youtube.refresh(cfg, tokens)).toBeNull();
    const calls = fakeFetch([[/oauth2.googleapis.com\/token/, () => ({ json: { access_token: 'new', expires_in: 3600 } })]]);
    const fresh = await youtube.refresh(cfg, { ...tokens, expiresAt: Date.now() + 10_000 });
    expect(fresh).toMatchObject({ accessToken: 'new', refreshToken: 'SECRET-REFRESH' });
    expect(calls[0]!.body).toContain('grant_type=refresh_token');
  });
});

describe('TikTok', () => {
  it('cuts files the way TikTok accepts', () => {
    expect(tiktokChunks(1000)).toMatchObject({ chunkSize: 1000, count: 1 });
    const big = tiktokChunks(105 * MB);
    expect(big.chunkSize).toBe(10 * MB);
    expect(big.count).toBe(10);
    expect(big.ranges.at(-1)).toEqual([90 * MB, 105 * MB]);
    expect(big.ranges.at(-1)![1] - big.ranges.at(-1)![0]).toBeLessThanOrEqual(128 * MB);
  });

  it('maps generic privacy words', () => {
    expect(tiktokPrivacy('public')).toBe('PUBLIC_TO_EVERYONE');
    expect(tiktokPrivacy('private')).toBe('SELF_ONLY');
    expect(tiktokPrivacy('SELF_ONLY')).toBe('SELF_ONLY');
    expect(tiktokPrivacy('unlisted')).toBeNull();
  });

  it('uses a hex PKCE challenge', () => {
    const url = new URL(tiktok.authorizeUrl(cfg, { state: 's', verifier: 'v'.repeat(43) }));
    expect(url.searchParams.get('code_challenge')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get('scope')).toBe('user.info.basic,video.publish,video.upload');
  });

  const creator = (options: string[]) => ({
    json: {
      data: {
        creator_username: 'gr7.cortes',
        creator_nickname: 'GR7',
        privacy_level_options: options,
        comment_disabled: false,
        duet_disabled: true,
        stitch_disabled: false,
        max_video_post_duration_sec: 600,
      },
      error: { code: 'ok', message: '' },
    },
  });

  it('sends the video to the inbox when the app may not post publicly', async () => {
    const calls = fakeFetch([
      [/creator_info/, () => creator(['SELF_ONLY'])],
      [/inbox\/video\/init/, () => ({ json: { data: { publish_id: 'inbox-1', upload_url: 'https://upload.tiktok.example/u2' }, error: { code: 'ok' } } })],
      [/upload\.tiktok\.example/, () => ({ status: 201 })],
    ]);
    expect(await tiktok.start(tokens, post({ privacy: 'public' }))).toEqual({ status: 'processing', externalId: 'inbox-1' });
    expect(JSON.parse(calls[1]!.body as string)).toEqual({ source_info: { source: 'FILE_UPLOAD', video_size: 1000, chunk_size: 1000, total_chunk_count: 1 } });
  });

  it('falls back to the inbox when TikTok refuses an unaudited direct post', async () => {
    fakeFetch([
      [/creator_info/, () => creator(['PUBLIC_TO_EVERYONE', 'SELF_ONLY'])],
      [/publish\/video\/init/, () => ({ status: 403, json: { error: { code: 'unaudited_client_can_only_post_to_private_accounts', message: 'Please review our integration guidelines' } } })],
      [/inbox\/video\/init/, () => ({ json: { data: { publish_id: 'inbox-2', upload_url: 'https://upload.tiktok.example/u3' }, error: { code: 'ok' } } })],
      [/upload\.tiktok\.example/, () => ({ status: 201 })],
    ]);
    expect(await tiktok.start(tokens, post({ privacy: 'SELF_ONLY' }))).toEqual({ status: 'processing', externalId: 'inbox-2' });
  });

  it('goes to everyone when nothing was chosen', async () => {
    const calls = fakeFetch([
      [/creator_info/, () => creator(['PUBLIC_TO_EVERYONE', 'SELF_ONLY'])],
      [/video\/init/, () => ({ json: { data: { publish_id: 'pub-9', upload_url: 'https://upload.tiktok.example/u9' }, error: { code: 'ok' } } })],
      [/upload\.tiktok\.example/, () => ({ status: 201 })],
    ]);
    await tiktok.start(tokens, post({ privacy: null }));
    expect(JSON.parse(calls[1]!.body as string).post_info.privacy_level).toBe('PUBLIC_TO_EVERYONE');
  });

  it('inits a FILE_UPLOAD direct post and sends the bytes with Content-Range', async () => {
    const calls = fakeFetch([
      [/creator_info/, () => creator(['PUBLIC_TO_EVERYONE', 'SELF_ONLY'])],
      [/video\/init/, () => ({ json: { data: { publish_id: 'pub-1', upload_url: 'https://upload.tiktok.example/u1' }, error: { code: 'ok' } } })],
      [/upload\.tiktok\.example/, () => ({ status: 201 })],
    ]);
    const r = await tiktok.start(tokens, post({ privacy: 'SELF_ONLY' }));
    expect(r).toEqual({ status: 'processing', externalId: 'pub-1' });
    const init = JSON.parse(calls[1]!.body as string);
    expect(init.source_info).toEqual({ source: 'FILE_UPLOAD', video_size: 1000, chunk_size: 1000, total_chunk_count: 1 });
    expect(init.post_info).toMatchObject({ privacy_level: 'SELF_ONLY', disable_duet: true, title: 'Watch till the end\n\n#gaming #shorts' });
    expect(calls[2]!.headers['content-range']).toBe('bytes 0-999/1000');
  });

  it('follows the publish status to the public link', async () => {
    let status = 'PROCESSING_UPLOAD';
    fakeFetch([[/status\/fetch/, () => ({ json: { data: { status, publicaly_available_post_id: status === 'PUBLISH_COMPLETE' ? [7123] : [] }, error: { code: 'ok' } } })]]);
    const a = { externalId: 'pub-1', accountExternalId: 'open', accountHandle: 'gr7.cortes' };
    expect(await tiktok.check(tokens, a)).toEqual({ status: 'processing', externalId: 'pub-1' });
    status = 'PUBLISH_COMPLETE';
    expect(await tiktok.check(tokens, a)).toEqual({ status: 'published', externalId: '7123', url: 'https://www.tiktok.com/@gr7.cortes/video/7123' });
    status = 'SEND_TO_USER_INBOX';
    expect(await tiktok.check(tokens, a)).toEqual({ status: 'published', externalId: 'pub-1', url: null });
    status = 'FAILED';
    await expect(tiktok.check(tokens, a)).rejects.toThrow(/could not publish/);
  });
});

describe('Instagram', () => {
  it('creates a resumable Reels container and uploads to rupload.facebook.com', async () => {
    const calls = fakeFetch([
      [/graph\.facebook\.com\/v21\.0\/acct-1\/media$/, () => ({ json: { id: 'cont-9' } })],
      [/rupload\.facebook\.com/, () => ({ json: { success: true } })],
    ]);
    expect(await instagram.start(tokens, post())).toEqual({ status: 'processing', externalId: 'cont-9' });
    expect(calls[0]!.body).toContain('media_type=REELS');
    expect(calls[0]!.body).toContain('upload_type=resumable');
    expect(calls[1]!.url).toBe('https://rupload.facebook.com/ig-api-upload/v21.0/cont-9');
    expect(calls[1]!.headers).toMatchObject({ authorization: 'OAuth SECRET-ACCESS-TOKEN', offset: '0', file_size: '1000' });
  });

  it('starts over with a new container when an upload fails', async () => {
    vi.useFakeTimers();
    try {
      let made = 0;
      const calls = fakeFetch([
        [/acct-1\/media$/, () => ({ json: { id: `cont-${++made}` } })],
        [/rupload\.facebook\.com/, () => (made < 2 ? { status: 400, json: { debug_info: { type: 'ProcessingFailedError', message: 'Request processing failed' } } } : { json: { success: true } })],
      ]);
      const started = instagram.start(tokens, post());
      await vi.waitFor(() => expect(calls).toHaveLength(2), { timeout: 2000 });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await started).toEqual({ status: 'processing', externalId: 'cont-2' });
      expect(calls[3]!.url).toMatch(/cont-2$/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends a plain copy of a video Meta refused twice', async () => {
    const { runFfmpeg } = await import('@/video/ffmpeg');
    const file = path.join(await mkdtemp(path.join(tmpdir(), 'ig-')), 'odd.mp4');
    await runFfmpeg(['-f', 'lavfi', '-i', 'testsrc=size=540x960:rate=60:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1:sample_rate=44100', '-c:v', 'libx264', '-pix_fmt', 'yuv444p', '-c:a', 'aac', '-shortest', file]);
    let sent = 0;
    const calls = fakeFetch([
      [/acct-1\/media$/, () => ({ json: { id: 'cont-1' } })],
      [/rupload\.facebook\.com/, () => (++sent < 3 ? { status: 400, json: { debug_info: { type: 'ProcessingFailedError', message: 'Request processing failed' } } } : { json: { success: true } })],
    ]);
    // Only the waits between attempts are skipped: ffmpeg runs for real.
    const real = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => real(fn, (ms ?? 0) >= 2000 && (ms ?? 0) <= 60_000 ? 0 : ms)) as typeof setTimeout);
    try {
      expect(await instagram.start(tokens, post({ file: { path: file, size: 1 } }))).toEqual({ status: 'processing', externalId: 'cont-1' });
    } finally {
      spy.mockRestore();
    }
    const [first, second, third] = calls.filter((c) => c.url.includes('rupload')).map((c) => Buffer.from(c.body as Uint8Array));
    expect(second!.equals(first!)).toBe(true);
    expect(third!.equals(first!)).toBe(false);
    // The index comes before the pictures, so Meta can read it as it arrives.
    expect(third!.indexOf('moov')).toBeLessThan(third!.indexOf('mdat'));
  }, 30_000);

  it('puts the poll on the container, and posts without it when Meta refuses it', async () => {
    let refuse = false;
    const calls = fakeFetch([
      [/v25\.0\/acct-1\/media$/, () => (refuse ? { status: 400, json: { error: { message: 'Invalid parameter', code: 100, error_subcode: 2207103 } } } : { json: { id: 'cont-poll' } })],
      [/v21\.0\/acct-1\/media$/, () => ({ json: { id: 'cont-plain' } })],
      [/rupload\.facebook\.com/, () => ({ json: { success: true } })],
    ]);
    const asked = post({ options: { poll: ['Salah', "Eto'o"] } });
    expect(await instagram.start(tokens, asked)).toEqual({ status: 'processing', externalId: 'cont-poll' });
    expect(new URLSearchParams(String(calls[0]!.body)).get('poll_attachment')).toBe(`{"option_a":"Salah","option_b":"Eto'o"}`);
    refuse = true;
    expect(await instagram.start(tokens, asked)).toEqual({ status: 'processing', externalId: 'cont-plain' });
  });

  it('says whether the poll is on the Reel once it is out', async () => {
    let poll: unknown = { option_a: 'Salah', option_b: "Eto'o" };
    fakeFetch([
      [/cont-9\?fields=status_code/, () => ({ json: { status_code: 'FINISHED' } })],
      [/media_publish/, () => ({ json: { id: 'media-5' } })],
      [/media-5\?fields=permalink/, () => ({ json: { permalink: 'p' } })],
      [/media-5\/poll_attachment/, () => ({ json: poll as object })],
    ]);
    const a = { externalId: 'cont-9', accountExternalId: 'acct-1', accountHandle: null, poll: true };
    expect(await instagram.check(tokens, a)).toMatchObject({ status: 'published', pollLive: true });
    poll = { data: null };
    expect(await instagram.check(tokens, a)).toMatchObject({ status: 'published', pollLive: false });
  });

  it('publishes once the container is FINISHED and returns the permalink', async () => {
    let code = 'IN_PROGRESS';
    fakeFetch([
      [/cont-9\?fields=status_code/, () => ({ json: { status_code: code } })],
      [/media_publish/, () => ({ json: { id: 'media-5' } })],
      [/media-5\?fields=permalink/, () => ({ json: { permalink: 'https://www.instagram.com/reel/abc/' } })],
    ]);
    const a = { externalId: 'cont-9', accountExternalId: 'acct-1', accountHandle: 'gr7.cortes' };
    expect(await instagram.check(tokens, a)).toEqual({ status: 'processing', externalId: 'cont-9' });
    code = 'FINISHED';
    expect(await instagram.check(tokens, a)).toEqual({ status: 'published', externalId: 'media-5', url: 'https://www.instagram.com/reel/abc/' });
  });

  it('finds the post when the answer to publishing it was lost', async () => {
    fakeFetch([
      [/cont-9\?fields=status_code/, () => ({ json: { status_code: 'PUBLISHED' } })],
      [/\/media\?fields=id,permalink&limit=1/, () => ({ json: { data: [{ id: 'media-5', permalink: 'https://www.instagram.com/reel/abc/' }] } })],
    ]);
    expect(await instagram.check(tokens, { externalId: 'cont-9', accountExternalId: 'ig-1', accountHandle: null })).toEqual({ status: 'published', externalId: 'media-5', url: 'https://www.instagram.com/reel/abc/' });
  });

  it('refuses Reels shorter than 3 seconds', async () => {
    await expect(instagram.start(tokens, post({ durationSec: 2 }))).rejects.toThrow(/3 seconds/);
  });
});
