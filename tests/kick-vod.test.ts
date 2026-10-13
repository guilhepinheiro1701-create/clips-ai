/**
 * Kick VODs after Kick's 2026 id change, which broke yt-dlp's extractor
 * (404 on api/v1/video/{id}): the playback API, the channel's video list,
 * and the HLS playlist read directly — with an ad spliced in to prove it is
 * dropped before anything is timed.
 */
import { spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/video/ytdlp', async (orig) => {
  const real = await orig<typeof import('@/video/ytdlp')>();
  return {
    ...real,
    // What yt-dlp says today about a new-style Kick VOD id.
    fetchRemoteMetadata: vi.fn(async () => {
      throw new real.YtDlpError('The download failed: 01a12d8e-35a8-786b-82e9-71b1a64010b7: Unable to download JSON metadata: HTTP Error 404: Not Found', 'failed');
    }),
  };
});

import { isMasterPlaylist, parseMaster, parseMedia, pickVariant, rangePlaylist } from '@/vod/hls';
import { describeShape, findPlaylistUrl, readPlayback, readVideoEntry, resolveKickVod, KickVodError } from '@/vod/kick-vod';
import { downloadVodScan, downloadVodSections, probeVodSource, vodFormats } from '@/vod/source';
import { parseVodUrl } from '@/vod/url';
import type { HttpGetter } from '@/vod/chat/kick';
import { probeMedia } from '@/video/ffmpeg';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hasFfmpeg = spawnSync(FFMPEG, ['-version']).status === 0;
const ID = '01a12d8e-35a8-786b-82e9-71b1a64010b7';
const ref = parseVodUrl(`https://kick.com/dona/videos/${ID}`)!;

describe('playlists', () => {
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,NAME="1080p60"
1080p60/playlist.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=480x270
https://cdn.example/x/160p/playlist.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720
720p30/playlist.m3u8`;

  it('reads renditions and picks one by height or the cheapest', () => {
    expect(isMasterPlaylist(master)).toBe(true);
    const v = parseMaster(master, 'https://stream.kick.com/abc/media/hls/master.m3u8');
    expect(v.map((x) => x.height)).toEqual([1080, 270, 720]);
    expect(v[0].url).toBe('https://stream.kick.com/abc/media/hls/1080p60/playlist.m3u8');
    expect(pickVariant(v, { maxHeight: 720 })?.height).toBe(720);
    expect(pickVariant(v, { maxHeight: 1080 })?.height).toBe(1080);
    expect(pickVariant(v, { smallest: true })?.height).toBe(270);
    expect(pickVariant(v, { maxHeight: 144 })?.height).toBe(270);
  });

  it('drops ad segments served from elsewhere, so the broadcast clock starts at zero', () => {
    const media = parseMedia(
      `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXTINF:15.0,
https://ads.example/break/ad0.ts
#EXTINF:15.0,
https://ads.example/break/ad1.ts
#EXT-X-DISCONTINUITY
#EXTINF:6.0,
0.ts
#EXTINF:6.0,
1.ts
#EXTINF:6.0,
2.ts
#EXTINF:4.5,
3.ts
#EXT-X-ENDLIST`,
      'https://stream.kick.com/abc/media/hls/720p30/playlist.m3u8',
    );
    expect(media.droppedSec).toBe(30);
    expect(media.durationSec).toBe(22.5);
    expect(media.segments.map((s) => s.start)).toEqual([0, 6, 12, 18]);
    expect(media.segments[0].url).toBe('https://stream.kick.com/abc/media/hls/720p30/0.ts');

    const r = rangePlaylist(media, 7, 13);
    expect(r).toMatchObject({ start: 6, end: 18, segments: 2 });
    expect(r.text).toContain('https://stream.kick.com/abc/media/hls/720p30/1.ts');
    expect(r.text).not.toContain('ads.example');
    expect(r.text).toMatch(/#EXT-X-ENDLIST\n$/);
  });
});

describe('playback answers', () => {
  it('reads the playlist and the creator, and turns Kick refusals into readable errors', () => {
    expect(readPlayback({ playback_url: { vod: 'https://web.kick.com/api/v1/stream/manifest.m3u8?init=x' }, video_session: { creator_id: '668' } })).toEqual({
      playlistUrl: 'https://web.kick.com/api/v1/stream/manifest.m3u8?init=x', creatorId: '668', live: false,
    });
    expect(() => readPlayback({ data: { type: 'subscriber_only', details: 'subscribe to watch' } })).toThrow(/subscribers only/);
    expect(readPlayback({})).toEqual({ playlistUrl: null, creatorId: null, live: false });
  });

  it('finds the address and the creator wherever a reshaped answer puts them', () => {
    const reshaped = { data: { stream: { channel_id: 4242, sources: [{ type: 'hls', src: 'https://stream.kick.com/x/master.m3u8?token=a' }] } } };
    expect(readPlayback(reshaped)).toEqual({ playlistUrl: 'https://stream.kick.com/x/master.m3u8?token=a', creatorId: '4242', live: false });
    expect(findPlaylistUrl({ thumb: 'https://x/a.jpg', vod: 'https://x/v.m3u8' })).toBe('https://x/v.m3u8');
    // The error names the keys it got, never the values (addresses carry tokens).
    expect(describeShape({ message: 'Unauthorized', data: { session: { id: 1 } } })).toBe('{message:string, data:{session:{…}}}');
  });

  it('reads an entry of kick.com\'s channel video list (older field names)', () => {
    const meta = readVideoEntry(
      [{ id: 123, session_title: 'DONA vs YURI22', start_time: '2026-10-11 18:00:00', duration: 22242000, source: 'https://stream.kick.com/abc/master.m3u8', categories: [{ name: 'Counter-Strike' }], channel_id: 4242, video: { uuid: ID } }],
      ID, ref, '4242', 'ms',
    );
    expect(meta.duration).toBe(22242);
    expect(meta).toMatchObject({ found: true, title: 'DONA vs YURI22', categories: ['Counter-Strike'], playlist: 'https://stream.kick.com/abc/master.m3u8', timestamp: Date.parse('2026-10-11T18:00:00Z') / 1000 });
  });

  it('reads the video entry into yt-dlp-shaped metadata', () => {
    const meta = readVideoEntry(
      { data: [{ id: 'other' }, { id: ID, title: 'DONA vs YURI22', duration: 22242, start_time: '2026-10-11T18:00:00Z', category: { name: 'Counter-Strike' }, channel: { username: 'dona', slug: 'dona' }, thumbnail: { srcSet: 'https://img/a.jpg 480w, https://img/b.jpg 1080w' } }] },
      ID, ref, '123',
    );
    expect(meta).toMatchObject({ title: 'DONA vs YURI22', duration: 22242, channel: 'dona', channel_id: '123', categories: ['Counter-Strike'], thumbnail: 'https://img/b.jpg', timestamp: Date.parse('2026-10-11T18:00:00Z') / 1000 });
  });
});

describe.skipIf(!hasFfmpeg)('a stand-in Kick', () => {
  let server: Server;
  let base: string;
  let dir: string;
  const requests: string[] = [];
  /** How the stand-in's playback endpoint behaves. */
  let playbackMode: 'ok' | 'reshaped' | 'empty' = 'ok';
  const seg = (name: string) => path.join(dir, name);

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-kickhls-'));
    // 30 s of broadcast in 2 s TS segments with a tone, plus a separate 4 s "ad".
    const hls = (out: string, args: string[]) => expect(spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args, out]).status).toBe(0);
    hls(seg('main.m3u8'), ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:d=30', '-f', 'lavfi', '-i', 'sine=frequency=440:d=30', '-c:v', 'libx264', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-c:a', 'aac', '-shortest', '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_segment_filename', seg('main%03d.ts')]);
    hls(seg('ad.ts'), ['-f', 'lavfi', '-i', 'color=red:size=320x180:rate=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=1000:d=4', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', '-f', 'mpegts']);

    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      requests.push(`${req.method} ${url.pathname}`);
      const send = (status: number, body: string | Buffer, type = 'application/json') => res.writeHead(status, { 'content-type': type }).end(body);
      if (req.method === 'POST' && url.pathname === `/api/v1/stream/${ID}/playback`) {
        if (playbackMode === 'reshaped') return send(200, JSON.stringify({ message: 'ok', session: { token: 'x' } }));
        if (playbackMode === 'empty') return send(401, JSON.stringify({ message: 'Unauthorized' }));
        return send(200, JSON.stringify({ playback_url: { vod: `${base}/hls/master.m3u8` }, video_session: { creator_id: '4242' } }));
      }
      if (url.pathname === '/api/v2/channels/dona/videos') {
        if (playbackMode === 'empty') return send(200, JSON.stringify([]));
        return send(200, JSON.stringify([{ id: 9, session_title: 'DONA vs YURI22 (site list)', start_time: '2026-10-11 18:00:00', duration: 30000, source: `${base}/hls/master.m3u8`, categories: [{ name: 'Counter-Strike' }], channel_id: 4242, video: { uuid: ID } }]));
      }
      if (req.method === 'POST' && url.pathname.startsWith('/api/v1/stream/')) return send(404, JSON.stringify({ message: 'not found' }));
      if (url.pathname === '/api/v1/channels/4242/videos') {
        return send(200, JSON.stringify({ data: [{ id: ID, title: 'DONA vs YURI22 no CS', duration: 30, start_time: '2026-10-11T18:00:00Z', category: { name: 'Counter-Strike' }, channel: { username: 'dona', slug: 'dona' } }] }));
      }
      if (url.pathname === '/hls/master.m3u8') {
        return send(200, `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x180\nlow/playlist.m3u8\n`, 'application/vnd.apple.mpegurl');
      }
      if (url.pathname === '/hls/low/playlist.m3u8') {
        // The broadcast's playlist, with the ad spliced in after the first segment.
        const main = await readFile(seg('main.m3u8'), 'utf8');
        const spliced = main.replace(/(main000\.ts\n)/, `$1#EXT-X-DISCONTINUITY\n#EXTINF:4.0,\n${base}/ads/ad.ts\n#EXT-X-DISCONTINUITY\n`);
        return send(200, spliced, 'application/vnd.apple.mpegurl');
      }
      if (url.pathname.startsWith('/hls/low/')) return send(200, await readFile(seg(path.basename(url.pathname))), 'video/mp2t');
      if (url.pathname === '/ads/ad.ts') return send(200, await readFile(seg('ad.ts')), 'video/mp2t');
      send(404, '{}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    process.env.CLIPFORGE_KICK_API_BASE = base;
    process.env.CLIPFORGE_KICK_SITE_BASE = base;
  }, 60_000);

  afterAll(async () => {
    delete process.env.CLIPFORGE_KICK_API_BASE;
    delete process.env.CLIPFORGE_KICK_SITE_BASE;
    await new Promise<void>((r) => server.close(() => r()));
    await rm(dir, { recursive: true, force: true });
  });

  const direct: HttpGetter = {
    label: 'direct',
    async get(url, signal, init) {
      const res = await fetch(url, { signal, method: init?.method, body: init?.body, headers: init?.headers });
      return { status: res.status, body: await res.text() };
    },
  };

  it('resolves a VOD through the playback API and the channel list', async () => {
    const src = await resolveKickVod(ref, { getters: [direct] });
    expect(src.playlistUrl).toBe(`${base}/hls/master.m3u8`);
    expect(src.meta).toMatchObject({ title: 'DONA vs YURI22 no CS', duration: 30, channel_id: '4242', categories: ['Counter-Strike'] });
    await expect(resolveKickVod({ ...ref, id: '00000000-0000-0000-0000-000000000000' }, { getters: [direct] })).rejects.toThrow(/does not list this VOD/);
  });

  it('tries the next client when the first is turned away with a JSON block, not just a Cloudflare page', async () => {
    const blockedClient: HttpGetter = {
      label: 'direct',
      get: async () => ({ status: 403, body: JSON.stringify({ error: 'Request blocked by security policy.', reference: 'r1' }) }),
    };
    const src = await resolveKickVod(ref, { getters: [blockedClient, { ...direct, label: 'yt-dlp impersonation' }] });
    expect(src.playlistUrl).toBe(`${base}/hls/master.m3u8`);
    expect(src.creatorId).toBe('4242');
  });

  it('falls back to the channel video list when the playback answer has another shape', async () => {
    playbackMode = 'reshaped';
    try {
      const src = await resolveKickVod(ref, { getters: [direct] });
      expect(src.playlistUrl).toBe(`${base}/hls/master.m3u8`);
      expect(src.creatorId).toBe('4242');
      // The creator came from kick.com's list; the details then from the web API's.
      expect(src.meta).toMatchObject({ title: 'DONA vs YURI22 no CS', duration: 30, categories: ['Counter-Strike'] });
      expect(requests).toContain('GET /api/v2/channels/dona/videos');
    } finally {
      playbackMode = 'ok';
    }
  });

  it('says what each way got back when none of them work', async () => {
    playbackMode = 'empty';
    try {
      const err = await resolveKickVod(ref, { getters: [direct] }).catch((e) => e);
      expect(err).toBeInstanceOf(KickVodError);
      // A 401/403 is Kick's protection, not an answer: every client is tried, and the error says so.
      expect(err.message).toMatch(/bot protection turned every client away \(direct: 401 \("Unauthorized"\)\)/);
      expect(err.message).toMatch(/does not list this VOD/);
      expect(err.blocked).toBe(true);
    } finally {
      playbackMode = 'ok';
    }
  });

  it('imports when yt-dlp answers 404, and downloads the scan and sections without the ad', async () => {
    const info = await probeVodSource(ref);
    expect(info).toMatchObject({ backend: 'kick-api', title: 'DONA vs YURI22 no CS', durationSec: 30, channelId: '4242', startedAt: '2026-10-11T18:00:00.000Z' });

    expect((await vodFormats(info)).map((f) => f.height)).toEqual([180]);

    const work = await mkdtemp(path.join(os.tmpdir(), 'clipforge-kickdl-'));
    try {
      const scan = await downloadVodScan(info, 'shorts', work);
      const scanLength = (await probeMedia(scan.path)).durationSec;
      // The whole broadcast, and not the 4 s ad.
      expect(scanLength).toBeGreaterThan(29);
      expect(scanLength).toBeLessThan(31);
      expect(requests.filter((r) => r.includes('/ads/'))).toHaveLength(0);

      const { files, planned } = await downloadVodSections(info, [{ vodStart: 9, vodEnd: 15, momentIds: ['m1'] }], work, { selector: 'unused', height: 720 });
      // Whole segments: 8–16 s of the broadcast.
      expect(planned[0]).toMatchObject({ vodStart: 8, vodEnd: 16, momentIds: ['m1'] });
      const length = (await probeMedia(files[0])).durationSec;
      expect(length).toBeGreaterThan(7.5);
      expect(length).toBeLessThan(8.5);
      expect((await readdir(work)).some((f) => f.startsWith('section-000') && f.endsWith('.mp4'))).toBe(true);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }, 120_000);
});
