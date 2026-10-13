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
import { env } from '@/lib/env';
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
  mode: VodMode,
  dir: string,
  options: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {},
): Promise<{ path: string; sizeBytes: number; hasVideo: boolean }> {
  // Shorts are found from chat and voice; the picture is not needed. Long
  // mode tells a game from a react from a "be right back" screen by the
  // picture, so it takes the smallest video instead.
  const format = mode === 'shorts' ? 'ba[vcodec=none]/worst[height<=360]/worst' : 'worst[height>=144][vcodec!=none]/worst';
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
  return { path: file, sizeBytes: size, hasVideo: mode === 'long' };
}

/**
 * Loudness per bin, in dBFS of the RMS.
 *
 * dB rather than a 0-1 fraction of the peak: over hours a single scream sets
 * the peak and squashes everything else towards zero, while dB keeps "louder
 * than usual" comparable from the first hour to the last.
 */
export async function measureLoudness(
  filePath: string,
  options: { binSec?: number; signal?: AbortSignal; durationSec?: number; onProgress?: (fraction: number) => void } = {},
): Promise<number[]> {
  const binSec = options.binSec ?? 1;
  const perBin = Math.round(SAMPLE_RATE * binSec);
  const bins: number[] = [];
  let sum = 0;
  let count = 0;
  let carry: Buffer | null = null;

  const fold = (chunk: Buffer) => {
    let data = chunk;
    if (carry) {
      data = Buffer.concat([carry, chunk]);
      carry = null;
    }
    const usable = data.length - (data.length % 2);
    for (let i = 0; i < usable; i += 2) {
      const s = data.readInt16LE(i) / 32768;
      sum += s * s;
      if (++count === perBin) {
        bins.push(toDb(sum / count));
        sum = 0;
        count = 0;
      }
    }
    if (usable < data.length) carry = data.subarray(usable);
    if (options.durationSec) options.onProgress?.(Math.min(1, (bins.length * binSec) / options.durationSec));
  };

  await runCommandBinary(
    env.FFMPEG_PATH,
    ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', filePath, '-vn', '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', '-'],
    { signal: options.signal, timeoutMs: 2 * 60 * 60 * 1000, onStdoutData: fold },
  );
  if (count > perBin / 4) bins.push(toDb(sum / count));
  return bins;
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
    env.FFMPEG_PATH,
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
