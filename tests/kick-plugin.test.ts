/**
 * ClipForge's yt-dlp plugin for Kick VODs, run by the real yt-dlp against a
 * stand-in Kick: the playback API turned away (403 {error, reference}, as Kick
 * answered a user), the VOD found through the channel's video list, its
 * metadata read, and a section downloaded through yt-dlp itself.
 */
import { spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchRemoteMetadata, runYtDlp, ytDlpPluginDir } from '@/video/ytdlp';
import { probeVodSource } from '@/vod/source';
import { parseVodUrl } from '@/vod/url';
import { probeMedia } from '@/video/ffmpeg';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const help = spawnSync('yt-dlp', ['--help'], { encoding: 'utf8' });
const ready = spawnSync(FFMPEG, ['-version']).status === 0 && help.status === 0 && help.stdout.includes('--plugin-dirs');
const ID = '01a12d8e-35a8-786b-82e9-71b1a64010b7';
const URL_ = `https://kick.com/dona/videos/${ID}`;

describe.skipIf(!ready)('the Kick plugin, through yt-dlp', () => {
  let server: Server;
  let base: string;
  let dir: string;
  const hits: string[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-kickplugin-'));
    expect(
      spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:d=20', '-f', 'lavfi', '-i', 'sine=frequency=440:d=20',
        '-c:v', 'libx264', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-c:a', 'aac', '-shortest', '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod',
        '-hls_segment_filename', path.join(dir, 'seg%03d.ts'), path.join(dir, 'main.m3u8')]).status,
    ).toBe(0);
    server = createServer(async (req, res) => {
      const u = new URL(req.url ?? '/', 'http://x');
      hits.push(`${req.method} ${u.pathname}`);
      const send = (status: number, body: string | Buffer, type = 'application/json') => res.writeHead(status, { 'content-type': type }).end(body);
      if (u.pathname === `/api/v1/stream/${ID}/playback`) return send(403, JSON.stringify({ error: 'Request blocked by security policy.', reference: 'abc123' }));
      if (u.pathname === '/api/v2/channels/dona/videos') {
        return send(200, JSON.stringify([{ id: 7, session_title: 'DONA vs YURI22 no CS', start_time: '2026-10-11 18:00:00', duration: 20000, source: `${base}/hls/master.m3u8`, categories: [{ name: 'Counter-Strike' }], channel_id: 4242, video: { uuid: ID } }]));
      }
      if (u.pathname === '/api/v1/channels/4242/videos') return send(403, JSON.stringify({ error: 'Request blocked by security policy.', reference: 'abc124' }));
      if (u.pathname === '/hls/master.m3u8') return send(200, '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x180\nlow/playlist.m3u8\n', 'application/vnd.apple.mpegurl');
      if (u.pathname === '/hls/low/playlist.m3u8') return send(200, await readFile(path.join(dir, 'main.m3u8')), 'application/vnd.apple.mpegurl');
      if (u.pathname.startsWith('/hls/low/')) return send(200, await readFile(path.join(dir, path.basename(u.pathname))), 'video/mp2t');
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

  it('is shipped where yt-dlp looks for it', async () => {
    const files = await readdir(path.join(ytDlpPluginDir(), 'clipforge', 'yt_dlp_plugins', 'extractor'));
    expect(files).toContain('clipforge_kick.py');
  });

  it('reads the VOD when the playback API is blocked', async () => {
    const meta = await fetchRemoteMetadata(URL_);
    expect(meta).toMatchObject({ id: ID, title: 'DONA vs YURI22 no CS', duration: 20, channel: 'dona', channel_id: '4242', categories: ['Counter-Strike'] });
    expect(String(meta.extractor)).toMatch(/clipforge/);
    expect(hits).toContain(`POST /api/v1/stream/${ID}/playback`);

    const info = await probeVodSource(parseVodUrl(URL_)!);
    expect(info).toMatchObject({ backend: 'ytdlp', channelId: '4242', durationSec: 20, startedAt: '2026-10-11T18:00:00.000Z' });
  }, 120_000);

  it('downloads a section through yt-dlp', async () => {
    const out = await mkdtemp(path.join(os.tmpdir(), 'clipforge-kickplugin-dl-'));
    try {
      await runYtDlp(URL_, ['-f', 'b', '--download-sections', '*4-10', '-o', path.join(out, 'section.%(ext)s'), '--remux-video', 'mp4'], { timeoutMs: 120_000 });
      const [file] = (await readdir(out)).filter((f) => f.endsWith('.mp4'));
      expect(file).toBeTruthy();
      const length = (await probeMedia(path.join(out, file))).durationSec;
      expect(length).toBeGreaterThan(5);
      expect(length).toBeLessThan(9);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});
