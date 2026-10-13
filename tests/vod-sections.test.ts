/**
 * Downloading pieces of a VOD and joining them — against real yt-dlp and
 * ffmpeg, on a local HLS stream built for the test.
 *
 * The stream's brightness encodes its own clock (one step per second, in a
 * 60 s cycle), so after the download the test can look at a frame of the
 * joined file and read back which second of the broadcast it came from.
 */
import { spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hasTools = spawnSync(FFMPEG, ['-version']).status === 0 && spawnSync('yt-dlp', ['--version']).status === 0;

// yt-dlp is only ever pointed at Twitch and Kick by the app. Here it is
// pointed at the local stream, with ClipForge's exact arguments otherwise.
vi.mock('@/video/ytdlp', async () => {
  const { runCommand } = await import('@/video/process');
  return {
    runYtDlp: async (url: string, args: string[], options: { signal?: AbortSignal; onStdout?: (c: string) => void } = {}) => {
      await runCommand('yt-dlp', ['--ignore-config', '--no-warnings', '--newline', '--progress', ...args, url], {
        signal: options.signal,
        onStdout: options.onStdout,
        timeoutMs: 300_000,
      });
    },
  };
});

const { planSections, downloadSections, stitchSections, toVodTime, fromVodTime, clampToSection, chooseQuality } =
  await import('@/vod/sections');
const { measureLoudness, measureVisual } = await import('@/vod/scan');

let dir: string;
let server: Server;
let base: string;

beforeAll(async () => {
  if (!hasTools) return;
  dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-hls-'));
  const hls = path.join(dir, 'hls');
  await mkdir(hls);
  // Six minutes, 2 s segments, keyframe every second. The audio is silent
  // except for loud tone bursts at 100 s and 250 s.
  const res = spawnSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', "color=c=black:s=160x90:r=10,geq=lum='mod(floor(T),60)*4':cb=128:cr=128",
    '-f', 'lavfi', '-i', "aevalsrc='if(between(t,100,104)+between(t,250,254),0.8,0.01)*sin(2*PI*440*t)':s=8000",
    '-t', '360',
    '-c:v', 'libx264', '-g', '10', '-preset', 'ultrafast', '-c:a', 'aac', '-ar', '44100',
    '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod',
    '-hls_segment_filename', path.join(hls, 'seg%03d.ts'),
    path.join(hls, 'index.m3u8'),
  ]);
  if (res.status !== 0) throw new Error(res.stderr.toString());

  server = createServer((req, res) => {
    const file = path.join(hls, path.basename(req.url ?? ''));
    if (!existsSync(file)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader('content-type', file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t');
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
}, 120_000);

afterAll(async () => {
  server?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** Which second of the broadcast a frame of `file` shows, from its brightness. */
function clockAt(file: string, t: number): number {
  const out = spawnSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1',
    '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', '-',
  ]);
  // format=gray expands limited-range luma (16-235) to full range; undo it.
  return Math.round((out.stdout[0] * 219) / 255 / 4 + 4) % 60;
}

describe('section planning', () => {
  it('pads the moments and merges the ones that touch', () => {
    const planned = planSections(
      [
        { id: 'a', start: 100, end: 130 },
        { id: 'b', start: 170, end: 200 },
        { id: 'c', start: 900, end: 930 },
      ],
      3600,
      { before: 30, after: 20 },
    );
    expect(planned).toEqual([
      { vodStart: 70, vodEnd: 220, momentIds: ['a', 'b'] },
      { vodStart: 870, vodEnd: 950, momentIds: ['c'] },
    ]);
  });

  it('maps between the joined file and the broadcast', () => {
    const sections = [
      { start: 0, end: 150, vodStart: 70, momentIds: ['a'] },
      { start: 150, end: 230, vodStart: 870, momentIds: ['c'] },
    ];
    expect(toVodTime(sections, 10)).toBe(80);
    expect(toVodTime(sections, 160)).toBe(880);
    expect(fromVodTime(sections, 900)).toBe(180);
    expect(fromVodTime(sections, 500)).toBeNull();
    expect(clampToSection(sections, 140, 170)).toEqual({ start: 140, end: 150 });
  });

  it('picks the best quality that fits the budget', () => {
    const formats = [
      { height: 1080, tbr: 8000, vcodec: 'avc1' },
      { height: 720, tbr: 3000, vcodec: 'avc1' },
      { height: 480, tbr: 1500, vcodec: 'avc1' },
      { height: null, tbr: 160, vcodec: 'none' },
    ];
    // 20 minutes at 8 Mbps is 1.2 GB.
    expect(chooseQuality(formats, 1200, 2 * 1024 ** 3).height).toBe(1080);
    // Two hours at 8 Mbps would be 7.2 GB; 720p is 2.7 GB; 480p fits.
    expect(chooseQuality(formats, 7200, 2 * 1024 ** 3).height).toBe(480);
  });
});

describe.runIf(hasTools)('downloading and joining sections', () => {
  it('downloads only the requested stretches and joins them in order', async () => {
    const out = await mkdtemp(path.join(dir, 'dl-'));
    const planned = [
      { vodStart: 60, vodEnd: 90, momentIds: ['a'] },
      { vodStart: 245, vodEnd: 280, momentIds: ['b'] },
    ];
    const files = await downloadSections(`${base}/index.m3u8`, planned, out, { selector: 'b/bv*+ba' });
    expect(files).toHaveLength(2);

    const joined = path.join(out, 'joined.mp4');
    const sections = await stitchSections(files, planned, joined);
    expect(sections[0].start).toBe(0);
    expect(sections[1].start).toBeCloseTo(sections[0].end, 3);
    // HLS cuts land on segment edges: within a segment of what was asked.
    expect(sections[0].end).toBeGreaterThan(28);
    expect(sections[0].end).toBeLessThan(34);
    expect(sections[1].end - sections[1].start).toBeGreaterThan(33);

    // A frame 10 s into each section shows the broadcast second it should.
    for (const s of sections) {
      const shown = clockAt(joined, s.start + 10);
      const expected = toVodTime(sections, s.start + 10)! % 60;
      expect(Math.abs(shown - expected)).toBeLessThanOrEqual(2);
    }
  }, 120_000);

  it('measures loudness and picture over the whole stream', async () => {
    const loud = await measureLoudness(`${dir}/hls/index.m3u8`, { binSec: 1 });
    expect(loud.length).toBeGreaterThanOrEqual(358);
    expect(loud[102]).toBeGreaterThan(loud[50] + 20);
    expect(loud[252]).toBeGreaterThan(loud[200] + 20);

    const visual = await measureVisual(`${dir}/hls/index.m3u8`, { stepSec: 2 });
    expect(visual.frames.length).toBeGreaterThanOrEqual(175);
    // Brightness at 40 s is 40 × 4 = 160.
    expect(Math.abs((visual.frames[20][0] * 219) / 255 + 16 - 160)).toBeLessThanOrEqual(8);
  }, 120_000);
});
