/**
 * ffmpeg / ffprobe wrappers.
 *
 * All video work in the app happens here. Nothing in this file blocks the
 * event loop — every call is an async child process — and every long-running
 * call reports progress and honours an AbortSignal so the user's "Cancel"
 * button actually stops work rather than just hiding it.
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { env } from '@/lib/env';
import type { MediaProbe, Scene } from '@/types';
import { round } from '@/lib/utils';
import { CommandCancelledError, CommandError, commandExists, runCommand, type RunOptions } from './process';
import { encoderArgs, markHardwareFailed, pickEncoder, type VideoEncoder } from './encoder';

export interface FfmpegProgress {
  /** Seconds of output produced so far. */
  outTimeSec: number;
  fraction: number;
  speed: number | null;
}

let ffmpegVersionCache: string | null | undefined;

export async function getFfmpegVersion(): Promise<string | null> {
  if (ffmpegVersionCache !== undefined) return ffmpegVersionCache;
  ffmpegVersionCache = await commandExists(env.FFMPEG_PATH);
  return ffmpegVersionCache;
}

export function resetFfmpegVersionCache() {
  ffmpegVersionCache = undefined;
}

export async function hasFfmpeg(): Promise<boolean> {
  return (await getFfmpegVersion()) !== null;
}

/**
 * What this ffmpeg's drawtext can do. FFmpeg 6.1 added `y_align=font` (lines
 * placed and boxed by the font's height rather than each line's own glyphs,
 * so "ace" and "Ég" get the same box) and per-side box borders. Older builds
 * reject the options outright, so they are only used when the help lists them.
 */
export interface DrawtextFeatures {
  fontAlign: boolean;
}

let drawtextCache: Promise<DrawtextFeatures> | null = null;

export function readDrawtextFeatures(help: string): DrawtextFeatures {
  return { fontAlign: /\by_align\b/.test(help) && /boxborderw\s+<string>/.test(help) };
}

export function drawtextFeatures(): Promise<DrawtextFeatures> {
  drawtextCache ??= runCommand(env.FFMPEG_PATH, ['-hide_banner', '-h', 'filter=drawtext'], { timeoutMs: 10_000 })
    .then((r) => readDrawtextFeatures(`${r.stdout}\n${r.stderr}`))
    .catch(() => ({ fontAlign: false }));
  return drawtextCache;
}

// ---------------------------------------------------------------------------
// Probing
// ---------------------------------------------------------------------------

export interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  duration?: string;
  tags?: { rotate?: string };
  side_data_list?: Array<{ side_data_type?: string; rotation?: number }>;
  disposition?: { attached_pic?: number };
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; size?: string; bit_rate?: string; format_name?: string };
}

function parseFrameRate(value: string | undefined): number {
  if (!value) return 0;
  const [num, den] = value.split('/').map(Number);
  if (!Number.isFinite(num)) return 0;
  if (!den) return num;
  return den === 0 ? 0 : round(num / den, 3);
}

/**
 * The size a video is shown at. Phones store portrait video as landscape
 * frames plus a rotation tag, and ffmpeg turns the frames upright when it
 * decodes them, so every crop and frame we take is in the rotated size: the
 * coded width and height are swapped for a quarter turn.
 */
export function displaySize(stream: FfprobeStream): { width: number; height: number } {
  const width = stream.width ?? 0;
  const height = stream.height ?? 0;
  const matrix = stream.side_data_list?.find((d) => d.side_data_type === 'Display Matrix')?.rotation;
  const rotation = Number(matrix ?? stream.tags?.rotate ?? 0);
  const quarterTurn = Number.isFinite(rotation) && Math.abs(Math.round(rotation)) % 180 === 90;
  return quarterTurn ? { width: height, height: width } : { width, height };
}

export async function probeMedia(filePath: string, options: RunOptions = {}): Promise<MediaProbe> {
  const { stdout } = await runCommand(
    env.FFPROBE_PATH,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeoutMs: 120_000, ...options },
  );

  let parsed: FfprobeOutput;
  try {
    parsed = JSON.parse(stdout) as FfprobeOutput;
  } catch {
    throw new CommandError('ffprobe returned unparseable output', env.FFPROBE_PATH, 0, stdout.slice(0, 500));
  }

  // The cover art of a song is a one-frame video stream, not a video.
  const video = parsed.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = parsed.streams?.find((s) => s.codec_type === 'audio');

  const duration = Number(parsed.format?.duration ?? video?.duration ?? 0);
  const size = video ? displaySize(video) : { width: 0, height: 0 };

  return {
    durationSec: Number.isFinite(duration) ? round(duration, 3) : 0,
    width: size.width,
    height: size.height,
    fps: parseFrameRate(video?.avg_frame_rate) || parseFrameRate(video?.r_frame_rate),
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    hasAudio: Boolean(audio),
    bitrate: Number(parsed.format?.bit_rate ?? 0) || 0,
    sizeBytes: Number(parsed.format?.size ?? 0) || 0,
  };
}

// ---------------------------------------------------------------------------
// Progress parsing
// ---------------------------------------------------------------------------

/** Parse `-progress pipe:2` key=value output into a progress callback. */
export function createProgressParser(
  totalDurationSec: number,
  onProgress?: (p: FfmpegProgress) => void,
): (chunk: string) => void {
  if (!onProgress) return () => {};
  let buffer = '';
  let speed: number | null = null;

  return (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('speed=')) {
        const v = parseFloat(trimmed.slice(6));
        speed = Number.isFinite(v) ? v : null;
      } else if (trimmed.startsWith('out_time_ms=') || trimmed.startsWith('out_time_us=')) {
        const micros = Number(trimmed.split('=')[1]);
        if (Number.isFinite(micros) && micros >= 0) {
          const outTimeSec = micros / 1_000_000;
          onProgress({
            outTimeSec,
            fraction: totalDurationSec > 0 ? Math.min(0.999, outTimeSec / totalDurationSec) : 0,
            speed,
          });
        }
      } else if (trimmed === 'progress=end') {
        onProgress({ outTimeSec: totalDurationSec, fraction: 1, speed });
      }
    }
  };
}

/** Run ffmpeg with machine-readable progress on stderr. */
export async function runFfmpeg(
  args: string[],
  options: RunOptions & { totalDurationSec?: number; onProgress?: (p: FfmpegProgress) => void; stallMs?: number } = {},
): Promise<void> {
  const { totalDurationSec = 0, onProgress, stallMs = FFMPEG_STALL_MS, ...rest } = options;
  const parser = createProgressParser(totalDurationSec, onProgress);

  // `-progress` writes a block about twice a second for as long as ffmpeg
  // works. A hardware encoder on a graphics card that came back badly from a
  // suspend can instead hang inside the driver for good, with no error and no
  // output: a 38-minute preview sat there for over an hour. Silence this long
  // is a stall; it ends as a CommandError, so callers that fall back to the
  // CPU on a hardware failure do so.
  const stall = new AbortController();
  const outer = rest.signal;
  const forward = () => stall.abort();
  outer?.addEventListener('abort', forward, { once: true });
  let stalled = false;
  let timer: NodeJS.Timeout | null = null;
  let giveUp: (err: Error) => void = () => {};
  const gaveUp = new Promise<never>((_, reject) => (giveUp = reject));
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      stall.abort();
      // A process stuck in the driver may not even die on SIGKILL; do not
      // wait for it to close before moving on.
      setTimeout(() => giveUp(stallError()), Math.min(30_000, stallMs)).unref?.();
    }, stallMs);
    timer.unref?.();
  };
  const stallError = () =>
    new CommandError(`ffmpeg stopped making progress for ${Math.round(stallMs / 1000)}s and was stopped`, env.FFMPEG_PATH, null, 'stalled');
  arm();

  try {
    await Promise.race([
      runCommand(
        env.FFMPEG_PATH,
        ['-hide_banner', '-nostdin', '-loglevel', 'error', '-progress', 'pipe:2', '-y', ...args],
        {
          ...rest,
          signal: stall.signal,
          onStderr: (chunk) => {
            arm();
            parser(chunk);
            rest.onStderr?.(chunk);
          },
        },
      ),
      gaveUp,
    ]);
  } catch (err) {
    if (stalled && !outer?.aborted) throw stallError();
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    outer?.removeEventListener('abort', forward);
  }
}

/** No progress from ffmpeg for this long means it is stuck (see runFfmpeg). */
export const FFMPEG_STALL_MS = 3 * 60 * 1000;

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

/** Extract 16 kHz mono PCM — what every speech model wants. */
export async function extractAudio(
  inputPath: string,
  outputPath: string,
  options: RunOptions & { durationSec?: number; onProgress?: (fraction: number) => void } = {},
): Promise<void> {
  const { durationSec = 0, onProgress, ...rest } = options;
  await runFfmpeg(
    // The first audio track only: iPhone files carry a second spatial-audio
    // track ffmpeg cannot decode, which "best stream" selection may pick.
    ['-i', inputPath, '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', outputPath],
    {
      ...rest,
      totalDurationSec: durationSec,
      onProgress: onProgress ? (p) => onProgress(p.fraction) : undefined,
    },
  );
}

/** Split a wav into fixed-length chunks, returning paths plus their offsets. */
export async function splitAudio(
  inputPath: string,
  chunkSeconds: number,
  options: RunOptions = {},
): Promise<Array<{ path: string; offset: number }>> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-split-'));
  const pattern = path.join(dir, 'chunk-%04d.wav');

  await runCommand(
    env.FFMPEG_PATH,
    [
      '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
      '-i', inputPath,
      '-f', 'segment',
      '-segment_time', String(chunkSeconds),
      '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
      pattern,
    ],
    { timeoutMs: 60 * 60 * 1000, ...options },
  );

  const files = (await readdir(dir)).filter((f) => f.endsWith('.wav')).sort();
  return files.map((f, i) => ({ path: path.join(dir, f), offset: i * chunkSeconds }));
}

/**
 * Speech ranges derived from ffmpeg's silencedetect filter.
 * Returns the *non-silent* ranges, which is what the caller actually wants.
 */
export async function detectSilences(
  audioPath: string,
  durationSec: number,
  options: { noiseDb?: number; minSilenceSec?: number } & RunOptions = {},
): Promise<Array<{ start: number; end: number }>> {
  const { noiseDb = -30, minSilenceSec = 0.5, ...rest } = options;
  let stderr = '';

  await runCommand(
    env.FFMPEG_PATH,
    [
      '-hide_banner', '-nostdin',
      '-i', audioPath,
      '-af', `silencedetect=noise=${noiseDb}dB:d=${minSilenceSec}`,
      '-f', 'null', '-',
    ],
    { timeoutMs: 30 * 60 * 1000, ...rest, onStderr: (c) => { stderr += c; }, stderrLimit: 4 * 1024 * 1024 },
  ).catch((err) => {
    if (err instanceof CommandError) {
      stderr = err.stderr || stderr;
      return;
    }
    throw err;
  });

  const silences: Array<{ start: number; end: number }> = [];
  const startRe = /silence_start:\s*(-?[\d.]+)/g;
  const endRe = /silence_end:\s*(-?[\d.]+)/g;
  const starts: number[] = [];
  const ends: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = startRe.exec(stderr))) starts.push(Math.max(0, parseFloat(m[1])));
  while ((m = endRe.exec(stderr))) ends.push(Math.max(0, parseFloat(m[1])));

  for (let i = 0; i < starts.length; i++) {
    silences.push({ start: starts[i], end: ends[i] ?? durationSec });
  }

  // Invert the silence map into speech ranges.
  const speech: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const s of silences) {
    if (s.start > cursor + 0.05) speech.push({ start: round(cursor, 3), end: round(Math.min(s.start, durationSec), 3) });
    cursor = Math.max(cursor, s.end);
  }
  if (cursor < durationSec - 0.05) speech.push({ start: round(cursor, 3), end: round(durationSec, 3) });

  return speech.filter((r) => r.end > r.start);
}

// ---------------------------------------------------------------------------
// Scenes
// ---------------------------------------------------------------------------

/** Scene cuts via ffmpeg's scene score, converted into contiguous scenes. */
export async function detectScenes(
  inputPath: string,
  durationSec: number,
  options: { threshold?: number } & RunOptions = {},
): Promise<Scene[]> {
  const cuts = await detectSceneCuts(inputPath, 0, durationSec, options);
  const scenes: Scene[] = [];
  let start = 0;
  for (const cut of cuts) {
    if (cut - start < 0.6) continue;
    scenes.push({ start, end: cut, score: 0.8 });
    start = cut;
  }
  if (durationSec - start > 0.6) scenes.push({ start, end: round(durationSec, 3), score: 0.6 });

  return scenes;
}

/**
 * The times (in seconds of the source) where the picture cuts to another shot,
 * between `start` and `start + durationSec`. Reading only that range keeps a
 * single clip's re-framing quick on a long source.
 */
export async function detectSceneCuts(
  inputPath: string,
  start: number,
  durationSec: number,
  options: { threshold?: number } & RunOptions = {},
): Promise<number[]> {
  const { threshold = 0.32, ...rest } = options;
  const range = start > 0 ? ['-ss', start.toFixed(3), '-t', durationSec.toFixed(3)] : [];
  let stdout = '';

  await runCommand(
    env.FFMPEG_PATH,
    [
      '-hide_banner', '-nostdin', '-loglevel', 'error',
      // Decode on the graphics card when there is one; ffmpeg falls back to
      // the CPU by itself when it cannot.
      '-hwaccel', 'auto',
      ...range,
      '-i', inputPath,
      // Cuts are found just as well on small frames: comparing full 1080p
      // frames for every one of 70,000 frames cost a 40-minute video 10 to 14
      // minutes. Five frames a second still places a cut within 0.2 s.
      '-vf', `fps=5,scale=320:-2,select='gt(scene,${threshold})',metadata=print:file=-`,
      '-an', '-f', 'null', '-',
    ],
    { timeoutMs: 60 * 60 * 1000, ...rest, onStdout: (c) => { stdout += c; } },
  ).catch((err) => {
    // A source with no detectable cuts is not an error.
    if (!(err instanceof CommandError)) throw err;
  });

  const times: number[] = [];
  const re = /pts_time:([\d.]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stdout))) {
    const t = parseFloat(m[1]);
    if (Number.isFinite(t) && t > 0.2 && t < durationSec) times.push(round(start + t, 3));
  }

  return [...new Set(times)].sort((a, b) => a - b);
}

/** A frame that differs a lot from the one before it. */
export interface PictureJump {
  /** Time of the first new frame, in seconds of the source. */
  t: number;
  score: number;
}

/**
 * Every jump of the picture in a stretch, to the frame. `detectSceneCuts` reads
 * five frames a second, so its times are up to 0.2 s off: enough to group
 * shots, too coarse for a crop that has to jump on the very frame of the cut.
 */
export async function pictureJumps(inputPath: string, start: number, durationSec: number, options: RunOptions = {}): Promise<PictureJump[]> {
  let stdout = '';
  await runCommand(
    env.FFMPEG_PATH,
    [
      '-hide_banner', '-nostdin', '-loglevel', 'error', '-hwaccel', 'auto',
      '-ss', start.toFixed(3), '-t', durationSec.toFixed(3), '-i', inputPath,
      '-vf', `scale=320:-2,select='gt(scene,0.1)',metadata=print:file=-`,
      '-an', '-f', 'null', '-',
    ],
    { timeoutMs: 60 * 60 * 1000, ...options, onStdout: (c) => { stdout += c; } },
  ).catch((err) => {
    if (!(err instanceof CommandError)) throw err;
  });
  return [...stdout.matchAll(/pts_time:([\d.]+)\s+lavfi\.scene_score=([\d.]+)/g)]
    .map((m) => ({ t: round(start + Number(m[1]), 3), score: Number(m[2]) }));
}

/** Moves each time to the strongest jump within `reach` seconds of it; one with none near stays. */
export function snapToJumps(times: number[], jumps: PictureJump[], reach: number): number[] {
  return times.map((t) => {
    const near = jumps.filter((j) => Math.abs(j.t - t) <= reach);
    return near.length ? near.reduce((best, j) => (j.score > best.score ? j : best)).t : t;
  });
}

// ---------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------

/** Grab a single frame as a JPEG. */
export async function extractFrame(
  inputPath: string,
  outputPath: string,
  timeSec: number,
  options: { width?: number } & RunOptions = {},
): Promise<void> {
  const { width = 640, ...rest } = options;
  await runCommand(
    env.FFMPEG_PATH,
    [
      '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
      // -ss before -i seeks by keyframe (fast); accurate enough for a thumbnail.
      '-ss', String(Math.max(0, timeSec)),
      '-i', inputPath,
      '-frames:v', '1',
      '-vf', `scale=${width}:-2:flags=bicubic`,
      '-q:v', '3',
      outputPath,
    ],
    { timeoutMs: 120_000, ...rest },
  );
}

/**
 * Sample frames at a fixed rate into a directory. Used by the reframe analyser
 * to find where the subject is over time.
 */
export async function sampleFrames(
  inputPath: string,
  outputDir: string,
  options: { fps?: number; width?: number; start?: number; duration?: number } & RunOptions = {},
): Promise<string[]> {
  const { fps = 1, width = 320, start = 0, duration, ...rest } = options;
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y'];
  if (start > 0) args.push('-ss', String(start));
  args.push('-i', inputPath);
  if (duration) args.push('-t', String(duration));
  args.push('-vf', `fps=${fps},scale=${width}:-2`, '-q:v', '5', path.join(outputDir, 'frame-%05d.jpg'));

  await runCommand(env.FFMPEG_PATH, args, { timeoutMs: 30 * 60 * 1000, ...rest });
  const files = (await readdir(outputDir)).filter((f) => f.startsWith('frame-')).sort();
  return files.map((f) => path.join(outputDir, f));
}

/**
 * Per-frame brightness/motion statistics, extracted in a single pass without
 * writing any images. This is what drives subject tracking when no face
 * detector is available: the highest-energy region of the frame is where the
 * action is.
 */
export interface FrameStat {
  t: number;
  /** Mean luma, 0-255. */
  luma: number;
  /** Scene-change score against the previous frame, 0-1. */
  change: number;
}

export async function analyzeFrameStats(
  inputPath: string,
  options: { fps?: number; start?: number; duration?: number } & RunOptions = {},
): Promise<FrameStat[]> {
  const { fps = 2, start = 0, duration, ...rest } = options;
  let stdout = '';

  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error'];
  if (start > 0) args.push('-ss', String(start));
  args.push('-i', inputPath);
  if (duration) args.push('-t', String(duration));
  args.push(
    '-vf',
    `fps=${fps},scale=160:-2,signalstats,metadata=print:file=-`,
    '-an', '-f', 'null', '-',
  );

  await runCommand(env.FFMPEG_PATH, args, {
    timeoutMs: 30 * 60 * 1000,
    ...rest,
    onStdout: (c) => { stdout += c; },
  }).catch((err) => {
    if (!(err instanceof CommandError)) throw err;
  });

  const stats: FrameStat[] = [];
  const blocks = stdout.split(/frame:\d+\s+/).filter(Boolean);
  for (const block of blocks) {
    const t = parseFloat(/pts_time:([\d.]+)/.exec(block)?.[1] ?? 'NaN');
    const luma = parseFloat(/lavfi\.signalstats\.YAVG=([\d.]+)/.exec(block)?.[1] ?? 'NaN');
    if (!Number.isFinite(t)) continue;
    stats.push({
      t: round(t + start, 3),
      luma: Number.isFinite(luma) ? luma : 0,
      change: 0,
    });
  }

  for (let i = 1; i < stats.length; i++) {
    stats[i].change = round(Math.min(1, Math.abs(stats[i].luma - stats[i - 1].luma) / 40), 3);
  }

  return stats;
}

export async function cleanupTempDir(dir: string) {
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Preview proxy
// ---------------------------------------------------------------------------

/**
 * Transcode a source into a small, browser-friendly proxy.
 *
 * Two problems this solves, both of which otherwise leave the editor showing a
 * dead player:
 *
 *   1. Containers and codecs browsers cannot play at all (MKV with HEVC, AVI,
 *      ProRes, and so on).
 *   2. MP4s whose `moov` atom sits at the end of the file. Chromium requests
 *      the first range, fails to find the header and gives up with
 *      "no supported streams" rather than fetching the tail — so a perfectly
 *      valid file simply refuses to play. `-movflags +faststart` moves the
 *      header to the front.
 *
 * The proxy is also far smaller than the source, which is what makes scrubbing
 * a two-hour upload feel instant.
 */
export async function createPreviewProxy(
  inputPath: string,
  outputPath: string,
  options: RunOptions & {
    durationSec?: number;
    /** Long edge of the proxy, in pixels. */
    maxWidth?: number;
    onProgress?: (fraction: number) => void;
  } = {},
): Promise<void> {
  const { durationSec = 0, maxWidth = env.PREVIEW_MAX_WIDTH, onProgress, ...rest } = options;

  // Never upscale: `min(iw,W)` keeps a small source at its own size, and -2
  // keeps the height even, which both H.264 and VP9 require.
  const scale = `scale='min(${maxWidth},iw)':-2:flags=bicubic`;

  // A keyframe every second is what makes scrubbing land where the user
  // clicked instead of on the previous keyframe seconds earlier.
  const keyframes = ['-g', '30', '-force_key_frames', 'expr:gte(t,n_forced*1)'];

  const encoder = env.PREVIEW_CODEC === 'vp9' ? 'libx264' : await pickEncoder();
  const codecArgs = (encoder: VideoEncoder) =>
    env.PREVIEW_CODEC === 'vp9'
      ? [
          '-c:v', 'libvpx-vp9',
          '-crf', '36',
          '-b:v', '0',
          '-deadline', 'realtime',
          '-cpu-used', '5',
          '-row-mt', '1',
          '-pix_fmt', 'yuv420p',
          ...keyframes,
          '-c:a', 'libopus',
          '-b:a', '96k',
        ]
      : [
          // The graphics card when there is one (encoder.ts): the proxy is
          // built while whisper has the CPU, so this is where it pays most.
          ...encoderArgs(encoder, { quality: 'proxy' }),
          ...keyframes,
          // Moves the header to the front so the browser can start playing
          // before the whole file has arrived.
          '-movflags', '+faststart',
          '-c:a', 'aac',
          '-b:a', '96k',
          '-ar', '44100',
        ];

  const run = (enc: VideoEncoder) =>
    runFfmpeg(
      [
        // GPU decode when available; ffmpeg falls back to the CPU on its own.
        '-hwaccel', 'auto',
        '-i', inputPath,
        // First video and audio only; extra phone tracks (spatial audio,
        // metadata) can be undecodable and would fail the command.
        '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', scale,
        ...codecArgs(enc),
        '-ac', '2',
        outputPath,
      ],
      {
        ...rest,
        totalDurationSec: durationSec,
        onProgress: onProgress ? (p) => onProgress(p.fraction) : undefined,
        timeoutMs: 3 * 60 * 60 * 1000,
      },
    );
  try {
    await run(encoder);
  } catch (err) {
    if (encoder === 'libx264' || err instanceof CommandCancelledError || rest.signal?.aborted) throw err;
    markHardwareFailed();
    await run('libx264');
  }
}
