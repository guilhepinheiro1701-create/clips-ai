/**
 * The whole VOD pipeline, end to end, on a synthetic stream.
 *
 * Everything real except the two places the app talks to Twitch:
 *   - yt-dlp runs for real (metadata aside), pointed at a local HLS stream
 *     laid out like a Twitch VOD — a source rendition, a 160p one and an
 *     audio-only one;
 *   - the chat reader runs for real, against a local stand-in for Twitch's
 *     GraphQL endpoint.
 * The database, the worker, ffmpeg, the stream algorithm, transcription (the
 * demo provider) and an AI judge (a stand-in Ollama) are the app's own.
 *
 * The stream is 21 minutes with four planted moments: the streamer gets loud,
 * and eight seconds later chat floods with laughter. The test checks the
 * moments are found, only they are downloaded, and the clips land on them.
 *
 * Skips itself without Postgres, ffmpeg or yt-dlp. Set KEEP_VOD_FIXTURE=1 to
 * keep the project afterwards (to look at it in the app).
 */
import { spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hasTools = spawnSync(FFMPEG, ['-version']).status === 0 && spawnSync('yt-dlp', ['--version']).status === 0;

const VOD_ID = '9900112233';
const DURATION = 21 * 60;
const MOMENTS = [4 * 60, 9 * 60, 14 * 60, 18 * 60];
const LAG = 8;

let master = '';

vi.mock('@/video/ytdlp', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/video/ytdlp')>();
  const { runCommand } = await import('@/video/process');
  return {
    ...real,
    ytDlpStatus: async () => ({ version: 'test', invocation: { command: 'yt-dlp', prefix: [], via: 'PATH' }, tried: [] }),
    // What yt-dlp's Twitch extractor returns for a VOD, trimmed to the fields used.
    fetchRemoteMetadata: async () => ({
      id: `v${VOD_ID}`,
      title: 'ranked grind with chat',
      duration: DURATION,
      timestamp: 1_780_000_000,
      uploader: 'TestStreamer',
      webpage_url: `https://www.twitch.tv/videos/${VOD_ID}`,
      chapters: [
        { start_time: 0, end_time: 600, title: 'Just Chatting' },
        { start_time: 600, end_time: DURATION, title: 'VALORANT' },
      ],
      formats: [
        { format_id: 'audio_only', vcodec: 'none', tbr: 96 },
        { format_id: '160p', height: 160, tbr: 350, vcodec: 'avc1' },
        { format_id: '240p', height: 240, tbr: 1400, vcodec: 'avc1' },
      ],
    }),
    // Real yt-dlp, with the Twitch link swapped for the local stream.
    runYtDlp: async (_url: string, args: string[], options: { signal?: AbortSignal; onStdout?: (c: string) => void } = {}) => {
      await runCommand('yt-dlp', ['--ignore-config', '--no-warnings', '--newline', '--progress', ...args, master], {
        signal: options.signal,
        onStdout: options.onStdout,
        timeoutMs: 600_000,
      });
    },
  };
});

let gql = '';
vi.mock('@/vod/chat', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/vod/chat')>();
  const { fetchTwitchChat } = await import('@/vod/chat/twitch');
  return {
    ...real,
    fetchVodChat: (info: { id: string; durationSec: number }, opts: { signal?: AbortSignal; onProgress?: (f: number) => void } = {}) =>
      fetchTwitchChat(info.id, { durationSec: info.durationSec, endpoint: gql, ...opts }),
  };
});

const { prisma } = await import('@/lib/db');
const dbUp = await prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false);

let dir = '';
let hls: Server;
let twitch: Server;
let ollama: Server;
const judged: string[] = [];
let userId = '';
/** The project the first test makes, for the edits that follow. */
let projectId = '';
const saved = { ...process.env };

/** A busy-ish chat: two to three messages a second, floods after each moment. */
function chat() {
  const out: Array<{ id: string; t: number; login: string; text: string }> = [];
  let n = 0;
  let seed = 5;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let t = 0; t < DURATION; t++) {
    const k = 2 + Math.floor(rand() * 2);
    for (let i = 0; i < k; i++) out.push({ id: `n${n++}`, t: t + rand(), login: `u${Math.floor(rand() * 900)}`, text: ['ok', 'gg', 'nice', 'what rank', 'hi'][Math.floor(rand() * 5)] });
  }
  for (const m of MOMENTS) {
    for (let t = m + LAG; t < m + LAG + 12; t++) {
      for (let i = 0; i < 14; i++) out.push({ id: `n${n++}`, t: t + rand(), login: `v${Math.floor(rand() * 4000)}`, text: ['KEKW', 'OMEGALUL', 'CLIP IT', 'he really did that'][Math.floor(rand() * 4)] });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

beforeAll(async () => {
  if (!dbUp || !hasTools) return;
  // Encoding 21 minutes three times over takes a while; the stream is kept
  // between runs (it is the same every time) and only built when missing.
  dir = path.join(os.tmpdir(), 'clipforge-vod-fixture-v1');
  if (!existsSync(path.join(dir, 'master.m3u8'))) {
  await rm(dir, { recursive: true, force: true });
  for (const d of ['src', 'low', 'audio']) await mkdir(path.join(dir, d), { recursive: true });
  const loud = MOMENTS.map((m) => `between(t,${m},${m + 4})`).join('+');
  // Plain sine sources with a per-frame volume: an aevalsrc expression is
  // evaluated per sample and makes this take minutes.
  const res = spawnSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    // Durations on the sources: an output -t only bounds the first output,
    // and the other two would run forever.
    '-f', 'lavfi', '-i', `testsrc2=s=426x240:r=5:d=${DURATION}`,
    '-f', 'lavfi', '-i', `sine=f=200:sample_rate=22050:d=${DURATION}`,
    '-f', 'lavfi', '-i', `sine=f=420:sample_rate=22050:d=${DURATION}`,
    '-filter_complex',
    `[0:v]split=2[a][b];[b]scale=284:160[low];[1:a]volume=0.05[bed];[2:a]volume='if(${loud},0.7,0)':eval=frame[burst];[bed][burst]amix=inputs=2:normalize=0,asplit=3[a1][a2][a3]`,
    '-map', '[a]', '-map', '[a1]', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '10', '-c:a', 'aac',
    '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_segment_filename', path.join(dir, 'src/s%04d.ts'), path.join(dir, 'src/index.m3u8'),
    '-map', '[low]', '-map', '[a2]', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '10', '-c:a', 'aac',
    '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_segment_filename', path.join(dir, 'low/s%04d.ts'), path.join(dir, 'low/index.m3u8'),
    '-map', '[a3]', '-c:a', 'aac',
    '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_segment_filename', path.join(dir, 'audio/s%04d.ts'), path.join(dir, 'audio/index.m3u8'),
  ]);
  if (res.status !== 0) throw new Error(`ffmpeg: ${res.status} ${res.signal} ${res.error?.message ?? ''} ${res.stderr?.toString() ?? ''}`);
  await writeFile(
    path.join(dir, 'master.m3u8'),
    [
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=426x240,CODECS="avc1.64001e,mp4a.40.2",FRAME-RATE=5',
      'src/index.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=350000,RESOLUTION=284x160,CODECS="avc1.64000c,mp4a.40.2",FRAME-RATE=5',
      'low/index.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=96000,CODECS="mp4a.40.2"',
      'audio/index.m3u8',
      '',
    ].join('\n'),
  );
  }

  hls = createServer((req, res) => {
    const file = path.join(dir, path.normalize(decodeURIComponent((req.url ?? '').split('?')[0])).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(dir) || !existsSync(file)) return void res.writeHead(404).end();
    res.setHeader('content-type', file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t');
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((r) => hls.listen(0, '127.0.0.1', r));
  master = `http://127.0.0.1:${(hls.address() as { port: number }).port}/master.m3u8`;

  const comments = chat();
  twitch = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const vars = JSON.parse(body).variables;
      res.setHeader('content-type', 'application/json');
      if (vars.cursor) return void res.end(JSON.stringify([{ errors: [{ message: 'failed integrity check' }] }]));
      const page = comments.filter((c) => c.t >= vars.contentOffsetSeconds - 2).slice(0, 50);
      res.end(JSON.stringify([{
        data: { video: { comments: {
          edges: page.map((c) => ({ cursor: c.id, node: { id: c.id, contentOffsetSeconds: Math.floor(c.t), commenter: { id: c.login, login: c.login }, message: { fragments: [{ text: c.text, emote: null }] } } })),
          pageInfo: { hasNextPage: page.length === 50 || page.at(-1) !== comments.at(-1) },
        } } },
      }]));
    });
  });
  await new Promise<void>((r) => twitch.listen(0, '127.0.0.1', r));
  gql = `http://127.0.0.1:${(twitch.address() as { port: number }).port}/gql`;

  // A stand-in model: keeps every moment, opens two lines before the peak.
  ollama = createServer((req, res) => {
    if (req.url === '/api/tags') return void res.end(JSON.stringify({ models: [{ name: 'test' }] }));
    // A text model: no "vision" capability, so nobody watches the stream.
    if (req.url === '/api/show') return void res.end(JSON.stringify({ capabilities: ['completion'] }));
    // Where the model runs: nothing loaded in this stand-in.
    if (req.url === '/api/ps') return void res.end(JSON.stringify({ models: [] }));
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const json = JSON.parse(body);
      const system = json.messages[0].content as string;
      const user = json.messages[1].content as string;
      let content = '{"segments":[]}';
      if (system.includes('live-stream VODs')) {
        judged.push(user);
        const peak = user.split('\n').find((l) => l.startsWith('►'));
        const id = peak ? Number(/►L(\d+)/.exec(peak)![1]) : 0;
        content = JSON.stringify({ keep: true, score: 80, startLine: Math.max(0, id - 2), endLine: id + 2, title: 'Chat explodiu', reason: 'Chat lost it.', hashtags: ['#valorant'] });
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ message: { content } }));
    });
  });
  await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', r));
  process.env.AI_PROVIDER = 'ollama';
  process.env.OLLAMA_MODEL = 'test';
  process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${(ollama.address() as { port: number }).port}`;
  const { resetEnvCache } = await import('@/lib/env');
  resetEnvCache();

  const { hashPassword } = await import('@/lib/auth');
  const user = await prisma.user.create({
    data: { email: `vod-${Date.now()}@clipforge.test`, name: 'VOD Test', passwordHash: await hashPassword('vod-test-password-1'), plan: 'PRO' },
  });
  userId = user.id;
}, 300_000);

afterAll(async () => {
  hls?.close();
  twitch?.close();
  ollama?.close();
  for (const k of ['AI_PROVIDER', 'OLLAMA_MODEL', 'OLLAMA_BASE_URL']) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  if (userId && process.env.KEEP_VOD_FIXTURE !== '1') {
    await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    const { getStorage, storageKeys } = await import('@/storage');
    await getStorage().deletePrefix(storageKeys.userPrefix(userId)).catch(() => {});
  }
});

describe.runIf(dbUp && hasTools)('a Twitch VOD, end to end', () => {
  it('reads chat and audio, downloads only the moments, and makes clips on them', async () => {
    const { parseVodUrl } = await import('@/vod/url');
    const { probeVod } = await import('@/vod/probe');
    const { newVodState, readVodState } = await import('@/vod/state');
    const { toVodTime, sectionAt } = await import('@/vod/clock');
    const { createProcessingJob } = await import('@/services/jobs');
    const { runPipeline } = await import('@/workers/pipeline');
    const { DEFAULT_PROCESSING_OPTIONS, DEFAULT_SCORE_WEIGHTS } = await import('@/types');

    // What the import route does: read the VOD's details, attach them.
    const ref = parseVodUrl(`https://www.twitch.tv/videos/${VOD_ID}`)!;
    const info = await probeVod(ref);
    expect(info.chapters.map((c) => c.title)).toEqual(['Just Chatting', 'VALORANT']);

    const project = await prisma.project.create({
      data: {
        userId,
        name: info.title,
        options: { ...DEFAULT_PROCESSING_OPTIONS, clipCount: '3', weights: DEFAULT_SCORE_WEIGHTS } as object,
        video: {
          create: {
            status: 'PENDING', source: 'VOD', sourceUrl: info.url, originalName: 'stream.mp4', mimeType: 'video/mp4',
            vod: newVodState(info, 'shorts') as unknown as object,
          },
        },
      },
    });

    projectId = project.id;
    const { job } = await createProcessingJob({ projectId: project.id, vod: true });
    // Hold the job the way a worker does, so a dev server running alongside
    // does not claim it from the queue and run it a second time.
    const hold = () =>
      prisma.job.update({ where: { id: job.id }, data: { status: 'RUNNING', lockedBy: 'vitest', lockedAt: new Date(), heartbeatAt: new Date() } });
    await hold();
    const heartbeat = setInterval(() => void hold().catch(() => {}), 10_000);
    const controller = new AbortController();
    const result = await runPipeline({ jobId: job.id, projectId: project.id, signal: controller.signal, checkCancelled: async () => {} }).finally(
      () => clearInterval(heartbeat),
    );
    // Close it as the worker would, so nothing reclaims it afterwards.
    await prisma.job.update({ where: { id: job.id }, data: { status: 'COMPLETED', dedupeKey: null, finishedAt: new Date() } });

    const steps = await prisma.jobStep.findMany({ where: { jobId: job.id }, orderBy: { index: 'asc' } });
    expect(steps.slice(0, 3).map((s) => [s.key, s.status])).toEqual([
      ['vod_chat', 'COMPLETED'],
      ['vod_scan', 'COMPLETED'],
      ['vod_download', 'COMPLETED'],
    ]);
    const logs = (await prisma.jobLog.findMany({ where: { jobId: job.id }, orderBy: { createdAt: 'asc' } })).map((l) => l.message);
    expect(logs.join('\n')).toMatch(/Read [\d,]+ chat messages/);
    expect(logs.join('\n')).toMatch(/Chat trails the stream by about \d+s on this channel \(measured\)/);
    // The sections were transcribed while they downloaded, and the transcription step reused that.
    expect(logs.join('\n')).toMatch(/Transcribed all \d+ sections? while they downloaded/);
    expect(logs.join('\n')).toMatch(/Reusing the existing transcript/);

    const video = await prisma.video.findUniqueOrThrow({ where: { projectId: project.id } });
    const state = readVodState(video.vod)!;
    expect(Math.abs(state.lagSec! - LAG)).toBeLessThanOrEqual(3);
    // Every planted moment was found, at the moment rather than the chat spike.
    for (const m of MOMENTS) expect(state.moments.some((x) => Math.abs(x.peak - m) <= 5)).toBe(true);
    // Only stretches around moments were downloaded — a fraction of the stream.
    const downloaded = state.sections.reduce((s, x) => s + (x.end - x.start), 0);
    // Each moment comes with 90 s before and 60 s after, for the editor.
    expect(downloaded).toBeLessThan(DURATION * 0.6);
    // Joining adds a fraction of a second at each seam (audio priming).
    expect(Math.abs(video.durationSec - downloaded)).toBeLessThan(2);
    expect(video.status).toBe('READY');

    expect(result.clipsCreated).toBe(3);
    const clips = await prisma.clip.findMany({ where: { projectId: project.id }, include: { score: true } });
    expect(judged.length).toBeGreaterThanOrEqual(3);
    for (const c of clips) {
      const section = sectionAt(state.sections, c.start)!;
      expect(c.end).toBeLessThanOrEqual(section.end + 0.01);
      const vodStart = toVodTime(state.sections, c.start)!;
      const vodEnd = toVodTime(state.sections, c.end)!;
      // Each clip holds one of the planted moments.
      expect(MOMENTS.some((m) => vodStart <= m + 1 && vodEnd >= m + 2)).toBe(true);
      expect(c.score?.version).toBe('stream-v2');
      expect(c.title).toBe('Chat explodiu');
      expect(c.thumbnailKey).toBeTruthy();
    }
    // A game category: the reframe step ran with the gameplay profile.
    expect(logs.join('\n')).toMatch(/Live stream \(gameplay\)/);
  }, 900_000);

  /** Run a VOD edit job the way the worker would, holding it against a dev server. */
  async function runEdit(payload: import('@/services/jobs').VodEditPayload) {
    const { createVodEditJob } = await import('@/services/jobs');
    const { runVodEdit } = await import('@/workers/vod-edit');
    const { job } = await createVodEditJob(projectId, payload);
    await prisma.job.update({ where: { id: job.id }, data: { status: 'RUNNING', lockedBy: 'vitest', heartbeatAt: new Date() } });
    const result = await runVodEdit({ jobId: job.id, projectId, signal: new AbortController().signal, checkCancelled: async () => {} });
    await prisma.job.update({ where: { id: job.id }, data: { status: 'COMPLETED', dedupeKey: null } });
    const steps = await prisma.jobStep.findMany({ where: { jobId: job.id }, orderBy: { index: 'asc' } });
    return { result, steps, jobId: job.id };
  }

  it('extends a clip past what was downloaded, without moving any other clip', async () => {
    expect(projectId).toBeTruthy();
    const { readVodState } = await import('@/vod/state');
    const { toVodTime } = await import('@/vod/clock');
    const before = await prisma.video.findUniqueOrThrow({ where: { projectId } });
    const state = readVodState(before.vod)!;
    const clips = await prisma.clip.findMany({ where: { projectId }, orderBy: { index: 'asc' } });
    const target = clips[0];
    const others = clips.slice(1).map((c) => ({ id: c.id, start: c.start, end: c.end }));
    const vodStart = toVodTime(state.sections, target.start)!;
    const vodEnd = toVodTime(state.sections, target.end)!;
    const segmentsBefore = await prisma.transcriptSegment.count({ where: { transcript: { videoId: before.id } } });

    // 150 s earlier is well past the 90 s downloaded before the moment.
    const { result, steps } = await runEdit({ kind: 'extend', clipId: target.id, before: 150, after: 20 });
    expect(result.fetched).toBe(true);
    expect(steps.map((s) => [s.key, s.status])).toEqual([
      ['vod_more', 'COMPLETED'],
      ['vod_more_clip', 'COMPLETED'],
    ]);

    const after = await prisma.video.findUniqueOrThrow({ where: { projectId } });
    const next = readVodState(after.vod)!;
    expect(next.sections).toHaveLength(state.sections.length + 1);
    expect(after.durationSec).toBeGreaterThan(before.durationSec + 150);
    expect(after.storageKey).not.toBe(before.storageKey);
    expect(after.previewKey).toBeTruthy();
    expect(await prisma.transcriptSegment.count({ where: { transcript: { videoId: after.id } } })).toBeGreaterThan(segmentsBefore);

    const moved = await prisma.clip.findUniqueOrThrow({ where: { id: target.id } });
    const section = next.sections.at(-1)!;
    expect(moved.start).toBeGreaterThanOrEqual(section.start);
    expect(moved.end).toBeLessThanOrEqual(section.end + 0.01);
    // Same moment, now 150 s earlier and 20 s later, on the broadcast's clock.
    expect(toVodTime(next.sections, moved.start)!).toBeCloseTo(Math.max(0, vodStart - 150), 0);
    expect(toVodTime(next.sections, moved.end)!).toBeCloseTo(vodEnd + 20, 0);
    expect(moved.untouched).toBe(false);
    expect(moved.thumbnailKey).toBeTruthy();
    expect(Array.isArray(moved.captions)).toBe(true);

    // Nothing else moved.
    for (const o of others) {
      const c = await prisma.clip.findUniqueOrThrow({ where: { id: o.id } });
      expect([c.start, c.end]).toEqual([o.start, o.end]);
    }

    // The source really holds that part of the broadcast where the map says.
    const { probeMedia } = await import('@/video/ffmpeg');
    const { getStorage } = await import('@/storage');
    const { path: local, cleanup } = await getStorage().toLocalPath(after.storageKey!);
    try {
      expect((await probeMedia(local)).durationSec).toBeCloseTo(after.durationSec, 0);
    } finally {
      await cleanup();
    }
  }, 600_000);

  it('makes a clip of a moment the analysis passed over, and of any point of the stream', async () => {
    const { readVodState } = await import('@/vod/state');
    const { toVodTime } = await import('@/vod/clock');
    const state = readVodState((await prisma.video.findUniqueOrThrow({ where: { projectId } })).vod)!;
    const count = await prisma.clip.count({ where: { projectId } });

    // The fourth planted moment was found but not picked (three clips asked for).
    const unpicked = state.moments.find((m) => Math.abs(m.peak - MOMENTS[3]) <= 5)!;
    expect(unpicked).toBeTruthy();
    const one = await runEdit({ kind: 'clipAt', vodTime: unpicked.peak, momentId: unpicked.id });
    const made = await prisma.clip.findUniqueOrThrow({ where: { id: one.result.clipId }, include: { score: true } });
    const fresh = readVodState((await prisma.video.findUniqueOrThrow({ where: { projectId } })).vod)!;
    const at = toVodTime(fresh.sections, made.start)!;
    expect(at).toBeLessThan(MOMENTS[3] + 1);
    expect(toVodTime(fresh.sections, made.end)!).toBeGreaterThan(MOMENTS[3] + 2);
    expect(made.score?.version).toBe('stream-v2');
    expect(made.untouched).toBe(false);

    // A point nobody flagged: 10:30, in the middle of nothing.
    const two = await runEdit({ kind: 'clipAt', vodTime: 630, momentId: null });
    const free = await prisma.clip.findUniqueOrThrow({ where: { id: two.result.clipId } });
    const last = readVodState((await prisma.video.findUniqueOrThrow({ where: { projectId } })).vod)!;
    const freeAt = toVodTime(last.sections, free.start)!;
    expect(freeAt).toBeLessThan(630);
    expect(toVodTime(last.sections, free.end)!).toBeGreaterThan(630);
    expect(last.moments.some((m) => m.id.startsWith('u') && Math.abs(m.peak - 630) < 1)).toBe(true);
    expect(await prisma.clip.count({ where: { projectId } })).toBe(count + 2);
  }, 600_000);
});
