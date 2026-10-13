/**
 * Chat replay readers, against stand-ins for Twitch's GraphQL endpoint and
 * Kick's chat history API that behave like the real ones do today: Twitch
 * refuses cursor paging without an integrity token and pages by offset; Kick
 * answers a plain client with a Cloudflare page.
 */
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchTwitchChat, splitRanges } from '@/vod/chat/twitch';
import { cleanKickContent, fetchKickChat, type HttpGetter } from '@/vod/chat/kick';
import { parseOffset, parseVodUrl } from '@/vod/url';
import { vodInfoFromMetadata } from '@/vod/probe';

/** A 30-minute VOD with a comment every 0.5 s, and a burst of 120 at 600 s. */
const COMMENTS = (() => {
  const out: Array<{ id: string; t: number; login: string; text: string; emote?: boolean }> = [];
  for (let i = 0; i < 3600; i++) out.push({ id: `c${i}`, t: i * 0.5, login: `user${i % 97}`, text: i % 10 ? 'ok' : 'KEKW', emote: i % 10 === 0 });
  for (let i = 0; i < 120; i++) out.push({ id: `b${i}`, t: 600 + i * 0.005, login: `fan${i}`, text: 'OMEGALUL' });
  return out.sort((a, b) => a.t - b.t);
})();

let twitch: Server;
let twitchUrl = '';
const twitchCalls = { cursor: 0, offset: 0 };

beforeAll(async () => {
  twitch = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const op = JSON.parse(body);
      const vars = op.variables;
      res.setHeader('content-type', 'application/json');
      if (vars.cursor) {
        twitchCalls.cursor++;
        res.end(JSON.stringify([{ errors: [{ message: 'failed integrity check', code: 'IntegrityCheckFailed' }], data: { video: { comments: null } } }]));
        return;
      }
      twitchCalls.offset++;
      const from = vars.contentOffsetSeconds as number;
      // Like Twitch: ~50 comments starting a little before the offset.
      const page = COMMENTS.filter((c) => c.t >= from - 2).slice(0, 50);
      res.end(JSON.stringify([{
        data: {
          video: {
            comments: {
              edges: page.map((c) => ({
                cursor: `cur-${c.id}`,
                node: {
                  id: c.id,
                  contentOffsetSeconds: Math.floor(c.t),
                  commenter: { id: c.login, login: c.login },
                  message: { fragments: [{ text: c.text, emote: c.emote ? { emoteID: '1' } : null }] },
                },
              })),
              pageInfo: { hasNextPage: page.length > 0 && page[page.length - 1] !== COMMENTS[COMMENTS.length - 1] },
            },
          },
        },
      }]));
    });
  });
  await new Promise<void>((r) => twitch.listen(0, '127.0.0.1', r));
  twitchUrl = `http://127.0.0.1:${(twitch.address() as { port: number }).port}/gql`;
});
afterAll(() => new Promise<void>((r) => twitch.close(() => r())));

describe('VOD links', () => {
  it('recognises Twitch and Kick VODs, and nothing else', () => {
    expect(parseVodUrl('https://www.twitch.tv/videos/2245678901?t=1h2m3s')).toMatchObject({
      platform: 'twitch', id: '2245678901', url: 'https://www.twitch.tv/videos/2245678901', startAtSec: 3723,
    });
    expect(parseVodUrl('https://m.twitch.tv/gaules/video/2245678901')).toMatchObject({ platform: 'twitch', channel: 'gaules' });
    expect(parseVodUrl('https://kick.com/xqc/videos/5c697a87-afce-4256-b01f-3c8fe71ef5cb')).toMatchObject({
      platform: 'kick', channel: 'xqc', url: 'https://kick.com/xqc/videos/5c697a87-afce-4256-b01f-3c8fe71ef5cb',
    });
    expect(parseVodUrl('https://kick.com/video/5c697a87-afce-4256-b01f-3c8fe71ef5cb')?.url).toBe(
      'https://kick.com/video/videos/5c697a87-afce-4256-b01f-3c8fe71ef5cb',
    );
    expect(parseVodUrl('https://www.twitch.tv/gaules')).toBeNull();
    expect(parseVodUrl('https://clips.twitch.tv/SomeClip')).toBeNull();
    expect(parseVodUrl('https://kick.com/xqc')).toBeNull();
    expect(parseVodUrl('https://youtube.com/watch?v=abc')).toBeNull();
    expect(parseOffset('90')).toBe(90);
    expect(parseOffset('2m')).toBe(120);
  });

  it('reads chapters and the start time out of yt-dlp metadata', () => {
    const ref = parseVodUrl('https://www.twitch.tv/videos/123456')!;
    const info = vodInfoFromMetadata(ref, {
      title: 'ranked', duration: 7200, timestamp: 1_700_000_000, uploader: 'Streamer', channel_id: 789,
      chapters: [
        { start_time: 0, end_time: 1800, title: 'Just Chatting' },
        { start_time: 1800, end_time: 7200, title: 'VALORANT' },
      ],
    });
    expect(info.chapters.map((c) => c.title)).toEqual(['Just Chatting', 'VALORANT']);
    expect(info.startedAt).toBe(new Date(1_700_000_000_000).toISOString());
    expect(info.channelId).toBe('789');
  });
});

describe('Twitch chat replay', () => {
  it('falls back to offset paging when Twitch wants an integrity token, and reads the whole VOD', async () => {
    const result = await fetchTwitchChat('123', { durationSec: 1800, endpoint: twitchUrl, concurrency: 3 });
    expect(result.method).toBe('twitch-gql-offset');
    expect(twitchCalls.cursor).toBeGreaterThan(0);
    // The ordinary comments are read; a burst of 120 inside one second is
    // sampled by the offset query (a page is 50), and the odd comment right
    // beside it can be stepped over — counting chat, not archiving it.
    const ordinary = result.messages.filter((m) => m.text !== 'OMEGALUL');
    expect(ordinary.length).toBeGreaterThanOrEqual(3595);
    const burst = result.messages.filter((m) => m.text === 'OMEGALUL');
    expect(burst.length).toBeGreaterThanOrEqual(40);
    expect(new Set(result.messages.map((m) => `${m.t}|${m.user}|${m.text}`)).size).toBe(result.messages.length);
    expect(result.messages.find((m) => m.text === 'KEKW')?.emotes).toEqual(['KEKW']);
    expect(result.complete).toBe(true);
    for (let i = 1; i < result.messages.length; i++) expect(result.messages[i].t).toBeGreaterThanOrEqual(result.messages[i - 1].t);
  });

  it('splits a VOD into ranges that cover it exactly', () => {
    const ranges = splitRanges(3601, 8);
    expect(ranges[0].start).toBe(0);
    expect(ranges.at(-1)!.end).toBeGreaterThan(3601);
    for (let i = 1; i < ranges.length; i++) expect(ranges[i].start).toBe(ranges[i - 1].end);
  });
});

describe('Kick chat replay', () => {
  const started = '2026-05-01T20:00:00.000Z';
  const t0 = Date.parse(started);
  /** Kick: the messages within five seconds after start_time. */
  const kickMessages = Array.from({ length: 900 }, (_, i) => ({
    id: `k${i}`,
    created_at: new Date(t0 + i * 2000).toISOString(),
    content: i % 3 ? 'hello' : '[emote:37226:KEKW] [emote:37226:KEKW]',
    sender: { id: i % 50, username: `Viewer${i % 50}` },
  }));
  const kickPage = (url: string) => {
    const start = Date.parse(new URL(url).searchParams.get('start_time')!);
    const page = kickMessages.filter((m) => Date.parse(m.created_at) >= start && Date.parse(m.created_at) < start + 5000);
    return JSON.stringify({ data: { messages: page, cursor: null } });
  };

  it('uses the impersonating client when Cloudflare turns the plain one away', async () => {
    const blocked: HttpGetter = { label: 'direct', get: async () => ({ status: 403, body: '<!DOCTYPE html><title>Just a moment...</title>' }) };
    let used = 0;
    const browserLike: HttpGetter = { label: 'impersonating', get: async (url) => { used++; return { status: 200, body: kickPage(url) }; } };
    const result = await fetchKickChat({
      channelId: '668', startedAt: started, durationSec: 1800, baseUrl: 'https://kick.example', getters: [blocked, browserLike], concurrency: 4,
    });
    expect(result.method).toBe('kick-api (impersonating)');
    expect(used).toBeGreaterThan(100);
    expect(result.messages).toHaveLength(900);
    expect(result.messages[3].t).toBeCloseTo(6, 3);
    expect(result.messages[0]).toMatchObject({ text: 'KEKW KEKW', emotes: ['KEKW', 'KEKW'], user: 'viewer0' });
  });

  it('says plainly when every client is refused', async () => {
    const blocked: HttpGetter = { label: 'direct', get: async () => ({ status: 403, body: '<html>' }) };
    await expect(
      fetchKickChat({ channelId: '668', startedAt: started, durationSec: 60, getters: [blocked] }),
    ).rejects.toThrow(/refused every way of reading chat/);
  });

  it('turns inline emotes into words', () => {
    expect(cleanKickContent('lol [emote:1:OMEGALUL]  ok')).toEqual({ text: 'lol OMEGALUL ok', emotes: ['OMEGALUL'] });
  });
});

describe('requests through yt-dlp’s networking', async () => {
  const { spawnSync } = await import('node:child_process');
  const { pythonGetter } = await import('@/vod/chat/kick');
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const hasYtDlp = spawnSync(python, ['-c', 'import yt_dlp']).status === 0;

  it.runIf(hasYtDlp)('fetches through a long-lived Python helper', async () => {
    const server = createServer((req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ path: req.url })));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const getter = pythonGetter(2);
    try {
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) => getter.get(`http://127.0.0.1:${port}/messages?i=${i}`)),
      );
      results.forEach((r, i) => {
        expect(r.status).toBe(200);
        expect(JSON.parse(r.body).path).toBe(`/messages?i=${i}`);
      });
      expect(getter.label).toMatch(/yt-dlp/);
      const missing = await getter.get(`http://127.0.0.1:${port + 1}/nothing-listens-here`).catch((e) => e as Error);
      expect(missing).toBeInstanceOf(Error);
    } finally {
      getter.close?.();
      server.close();
    }
  }, 60_000);
});
