/**
 * The cheap pass over the whole broadcast.
 *
 * A VOD is hours long and only a few minutes of it become clips, so nothing
 * here touches full-quality video. The lowest rendition the platform offers
 * (Twitch's audio-only stream for Shorts; the smallest video for long mode,
 * where the picture matters) is fetched once and reduced to per-second
 * numbers: how loud it is, and how much the picture changes.
 *
 * Both reductions stream: eight hours of 8 kHz PCM is 460 MB, which is read
 * through and folded into bins as it goes rather than held in memory.
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { env as env_ } from '@/lib/env';
import { runCommandBinary } from '@/video/process';
import { runYtDlp } from '@/video/ytdlp';
import type { VodMode } from './types';

const SAMPLE_RATE = 8000;
/** The visual signature: a 16×9 greyscale thumbnail. */
export const SIG_W = 16;
export const SIG_H = 9;

/**
 * Download the scan rendition of a VOD into `dir`.
 *
 * yt-dlp fetches HLS fragments in parallel (-N), which is what makes an
 * eight-hour audio track a couple of minutes on a normal connection.
 */
export async function downloadScanMedia(
  url: string,
  _mode: VodMode,
  dir: string,
  options: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {},
): Promise<{ path: string; sizeBytes: number; hasVideo: boolean }> {
  // The smallest video, not audio alone: the picture changing (a fight, a
  // death screen, a game switching to a browser) is a signal in both modes,
  // and 160p costs barely more than the audio track.
  const format = 'worst[height>=144][vcodec!=none]/worst';
  await runYtDlp(url, ['-f', format, '-N', '8', '-o', path.join(dir, 'scan.%(ext)s')], {
    signal: options.signal,
    timeoutMs: 3 * 60 * 60 * 1000,
    onStdout: (chunk) => {
      for (const match of chunk.matchAll(/\[download\]\s+([\d.]+)%/g)) {
        const percent = Number(match[1]);
        if (Number.isFinite(percent)) options.onProgress?.(Math.min(1, percent / 100));
      }
    },
  });
  const files = (await readdir(dir)).filter((f) => f.startsWith('scan.') && !f.endsWith('.part') && !f.endsWith('.ytdl'));
  if (!files.length) throw new Error('yt-dlp finished without producing the scan file.');
  const file = path.join(dir, files[0]);
  const size = (await stat(file)).size;
  return { path: file, sizeBytes: size, hasVideo: true };
}

/**
 * What the streamer's audio sounds like, per bin — the voice thermometers.
 *
 * - loudness: dBFS of the RMS. dB rather than a 0-1 fraction of the peak:
 *   over hours a single scream sets the peak and squashes everything else,
 *   while dB keeps "louder than usual" comparable from first hour to last.
 * - bright: how much of the energy sits high (2–4 kHz), in dB against the
 *   whole. A shout, a scream, a shriek of laughter is bright; talking at a
 *   normal pitch, or game music, is not.
 * - voiced: share of the energy in the speech band (300–3000 Hz) — is
 *   someone talking, or is it game audio and silence?
 * - bursts: how hard the loudness pulses at three to eight times a second,
 *   against its own level. Laughter ("ha-ha-ha"), cheering and rapid
 *   shouting pulse like that; a steady voice or music much less.
 *
 * All of it from one pass over the same PCM the loudness always read, so
 * the extra thermometers cost a few filters per sample, not another decode.
 */
export interface AudioFeatures {
  loudness: number[];
  bright: number[];
  voiced: number[];
  bursts: number[];
}

/** A biquad band-pass (RBJ cookbook, constant peak gain), as a per-sample step. */
function bandPass(rate: number, center: number, q: number) {
  const w = (2 * Math.PI * center) / rate;
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const b2 = -alpha / a0;
  const a1 = (-2 * Math.cos(w)) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return (x: number) => {
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

export async function measureAudio(
  filePath: string,
  options: { binSec?: number; signal?: AbortSignal; durationSec?: number; onProgress?: (fraction: number) => void } = {},
): Promise<AudioFeatures> {
  const binSec = options.binSec ?? 1;
  const perBin = Math.round(SAMPLE_RATE * binSec);
  // The loudness envelope, 50 times a second, is what the pulses are read from.
  const perEnv = Math.round(SAMPLE_RATE / 50);
  const out: AudioFeatures = { loudness: [], bright: [], voiced: [], bursts: [] };
  const high = bandPass(SAMPLE_RATE, 2800, 0.9);
  const speech = bandPass(SAMPLE_RATE, 950, 0.45);
  let sum = 0;
  let sumHigh = 0;
  let sumSpeech = 0;
  let count = 0;
  let envSum = 0;
  let envCount = 0;
  let env: number[] = [];
  let carry: Buffer | null = null;

  const closeBin = () => {
    out.loudness.push(toDb(sum / count));
    out.bright.push(sum > 1e-9 ? Math.round(10 * Math.log10(Math.max(1e-12, sumHigh) / sum) * 10) / 10 : -40);
    out.voiced.push(sum > 1e-9 ? Math.round(Math.min(1, sumSpeech / sum) * 1000) / 1000 : 0);
    // Pulses: the envelope minus its own 0.3 s moving average, against its mean.
    let pulse = 0;
    let mean = 0;
    for (const e of env) mean += e;
    mean /= Math.max(1, env.length);
    for (let k = 0; k < env.length; k++) {
      let local = 0;
      let n = 0;
      for (let j = Math.max(0, k - 7); j <= Math.min(env.length - 1, k + 7); j++) {
        local += env[j];
        n++;
      }
      const d = env[k] - local / n;
      pulse += d * d;
    }
    out.bursts.push(mean > 1e-4 ? Math.round((Math.sqrt(pulse / Math.max(1, env.length)) / mean) * 1000) / 1000 : 0);
    sum = sumHigh = sumSpeech = 0;
    count = 0;
    env = [];
  };

  const fold = (chunk: Buffer) => {
    let data = chunk;
    if (carry) {
      data = Buffer.concat([carry, chunk]);
      carry = null;
    }
    const usable = data.length - (data.length % 2);
    for (let i = 0; i < usable; i += 2) {
      const s = data.readInt16LE(i) / 32768;
      const sq = s * s;
      sum += sq;
      const h = high(s);
      sumHigh += h * h;
      const v = speech(s);
      sumSpeech += v * v;
      envSum += sq;
      if (++envCount === perEnv) {
        env.push(Math.sqrt(envSum / envCount));
        envSum = 0;
        envCount = 0;
      }
      if (++count === perBin) closeBin();
    }
    if (usable < data.length) carry = data.subarray(usable);
    if (options.durationSec) options.onProgress?.(Math.min(1, (out.loudness.length * binSec) / options.durationSec));
  };

  await runCommandBinary(
    env_.FFMPEG_PATH,
    ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', filePath, '-vn', '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', '-'],
    { signal: options.signal, timeoutMs: 2 * 60 * 60 * 1000, onStdoutData: fold },
  );
  if (count > perBin / 4) closeBin();
  return out;
}

/** Loudness alone, in dBFS per bin (see measureAudio). */
export async function measureLoudness(
  filePath: string,
  options: { binSec?: number; signal?: AbortSignal; durationSec?: number; onProgress?: (fraction: number) => void } = {},
): Promise<number[]> {
  return (await measureAudio(filePath, options)).loudness;
}

function toDb(meanSquare: number): number {
  return meanSquare > 1e-10 ? Math.round(10 * Math.log10(meanSquare) * 10) / 10 : -100;
}

/**
 * A tiny greyscale frame every `stepSec`, from keyframes only.
 *
 * Decoding only keyframes (`-skip_frame nokey`) makes an eight-hour 160p
 * video a minute or two of work instead of twenty: streams put a keyframe
 * every two seconds, which is all the resolution this needs.
 */
export async function measureVisual(
  filePath: string,
  options: { stepSec?: number; signal?: AbortSignal } = {},
): Promise<{ stepSec: number; frames: Uint8Array[] }> {
  const stepSec = options.stepSec ?? 2;
  const frameBytes = SIG_W * SIG_H;
  const frames: Uint8Array[] = [];
  let pending: Buffer = Buffer.alloc(0);

  await runCommandBinary(
    env_.FFMPEG_PATH,
    [
      '-hide_banner', '-nostdin', '-loglevel', 'error',
      '-skip_frame', 'nokey',
      '-i', filePath,
      '-an',
      '-vf', `fps=1/${stepSec},scale=${SIG_W}:${SIG_H}:flags=area,format=gray`,
      '-f', 'rawvideo', '-',
    ],
    {
      signal: options.signal,
      timeoutMs: 2 * 60 * 60 * 1000,
      onStdoutData: (chunk) => {
        pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
        while (pending.length >= frameBytes) {
          frames.push(new Uint8Array(pending.subarray(0, frameBytes)));
          pending = pending.subarray(frameBytes);
        }
      },
    },
  );
  return { stepSec, frames };
}

/** Mean absolute difference of two signatures, 0-1. */
export function signatureDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
  return n ? sum / n / 255 : 0;
}

/** The facecam crop's signature: small enough to be cheap, big enough to see a head move. */
export const CAM_SIG = 24;

/**
 * How much the facecam changes, keyframe to keyframe: the streamer's body
 * reacting. Same keyframe-only decode as `measureVisual`, cropped to the cam
 * (`region` in the scan file's own pixels) before it is shrunk, so the game
 * around it does not count.
 */
export async function measureCamMotion(
  filePath: string,
  region: { x: number; y: number; w: number; h: number },
  options: { stepSec?: number; signal?: AbortSignal } = {},
): Promise<{ stepSec: number; values: number[] }> {
  const stepSec = options.stepSec ?? 2;
  const frameBytes = CAM_SIG * CAM_SIG;
  const values: number[] = [];
  let previous: Uint8Array | null = null;
  let pending: Buffer = Buffer.alloc(0);
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  const crop = `crop=${even(region.w)}:${even(region.h)}:${Math.max(0, Math.round(region.x))}:${Math.max(0, Math.round(region.y))}`;

  await runCommandBinary(
    env_.FFMPEG_PATH,
    [
      '-hide_banner', '-nostdin', '-loglevel', 'error',
      '-skip_frame', 'nokey',
      '-i', filePath,
      '-an',
      '-vf', `fps=1/${stepSec},${crop},scale=${CAM_SIG}:${CAM_SIG}:flags=area,format=gray`,
      '-f', 'rawvideo', '-',
    ],
    {
      signal: options.signal,
      timeoutMs: 2 * 60 * 60 * 1000,
      onStdoutData: (chunk) => {
        pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
        while (pending.length >= frameBytes) {
          const frame = new Uint8Array(pending.subarray(0, frameBytes));
          pending = pending.subarray(frameBytes);
          values.push(previous ? camChange(previous, frame) : 0);
          previous = frame;
        }
      },
    },
  );
  return { stepSec, values };
}

/**
 * Change between two cam frames, 0-1, with the overall brightness taken out
 * first: a lamp, a screen flash or the camera's auto-exposure shifting the
 * whole image is not the streamer moving.
 */
export function camChange(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  const shift = (mb - ma) / n;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(b[i] - a[i] - shift);
  return Math.round((sum / n / 255) * 10000) / 10000;
}
