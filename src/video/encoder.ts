/**
 * Which H.264 encoder renders use: the graphics card's when there is one.
 *
 * libx264 is excellent and slow; every recent NVIDIA, AMD and Intel GPU has a
 * hardware H.264 encoder that is several times faster and leaves the CPU free
 * for transcription and the rest of the pipeline. ffmpeg lists all of them
 * whether or not the hardware exists, so "listed" means nothing — each
 * candidate is tried on a few blank frames and the first that actually
 * encodes wins. The answer is cached for the life of the process.
 *
 * A hardware encode that fails mid-render (a driver hiccup, a busy GPU) is
 * retried once with libx264 by the caller, and the GPU is not tried again
 * until restart: a slower render beats a failed one.
 *
 * RENDER_ENCODER in .env picks one by hand: auto | libx264 | nvenc | amf | qsv
 * | videotoolbox.
 */
import { env } from '@/lib/env';
import { runCommand } from './process';

export type VideoEncoder = 'libx264' | 'h264_nvenc' | 'h264_amf' | 'h264_qsv' | 'h264_videotoolbox';

/** How hard to work: `final` for clips people post, `proxy` for the editor's preview. */
export type EncodeQuality = 'final' | 'proxy';

const HARDWARE: Record<string, VideoEncoder> = {
  nvenc: 'h264_nvenc',
  amf: 'h264_amf',
  qsv: 'h264_qsv',
  videotoolbox: 'h264_videotoolbox',
};

/**
 * ffmpeg arguments for one encoder: codec, rate control and pixel format.
 * `crf` is libx264's scale (lower is better); the hardware encoders get the
 * nearest equivalent of their own.
 */
export function encoderArgs(
  encoder: VideoEncoder,
  options: { quality: EncodeQuality; crf?: number; preset?: string },
): string[] {
  const proxy = options.quality === 'proxy';
  const crf = options.crf ?? (proxy ? 30 : 20);
  switch (encoder) {
    case 'h264_nvenc':
      return [
        '-c:v', 'h264_nvenc',
        '-preset', proxy ? 'p2' : 'p5',
        '-tune', 'hq',
        '-rc', 'vbr',
        '-cq', String(crf),
        '-b:v', '0',
        ...(proxy ? [] : ['-spatial-aq', '1', '-temporal-aq', '1']),
        '-profile:v', proxy ? 'main' : 'high',
        '-pix_fmt', 'yuv420p',
      ];
    case 'h264_amf':
      return [
        '-c:v', 'h264_amf',
        '-usage', 'transcoding',
        '-quality', proxy ? 'speed' : 'quality',
        '-rc', 'cqp',
        '-qp_i', String(crf - 1),
        '-qp_p', String(crf + 1),
        '-profile:v', proxy ? 'main' : 'high',
        '-pix_fmt', 'yuv420p',
      ];
    case 'h264_qsv':
      return [
        '-c:v', 'h264_qsv',
        '-preset', proxy ? 'veryfast' : 'slow',
        '-global_quality', String(crf),
        '-profile:v', proxy ? 'main' : 'high',
        '-pix_fmt', 'nv12',
      ];
    case 'h264_videotoolbox':
      return [
        '-c:v', 'h264_videotoolbox',
        // 1-100, higher is better; ~65 looks like CRF 20.
        '-q:v', String(Math.round(Math.max(30, Math.min(90, 105 - crf * 2)))),
        '-profile:v', proxy ? 'main' : 'high',
        '-pix_fmt', 'yuv420p',
      ];
    default:
      return [
        '-c:v', 'libx264',
        '-preset', options.preset ?? 'veryfast',
        '-crf', String(crf),
        '-profile:v', proxy ? 'baseline' : 'high',
        ...(proxy ? ['-level', '3.1'] : []),
        '-pix_fmt', 'yuv420p',
      ];
  }
}

/** Whether `encoder` really encodes on this machine: a few blank vertical frames. */
async function works(encoder: VideoEncoder): Promise<boolean> {
  try {
    await runCommand(
      env.FFMPEG_PATH,
      [
        '-hide_banner', '-nostdin', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=30:d=0.2',
        ...encoderArgs(encoder, { quality: 'final' }),
        '-frames:v', '5',
        '-f', 'null', '-',
      ],
      { timeoutMs: 20_000 },
    );
    return true;
  } catch {
    return false;
  }
}

let chosen: Promise<VideoEncoder> | null = null;
let hardwareFailed = false;

function candidates(): VideoEncoder[] {
  const wanted = (env.RENDER_ENCODER || 'auto').toLowerCase();
  if (wanted === 'libx264' || wanted === 'cpu') return [];
  if (HARDWARE[wanted]) return [HARDWARE[wanted]];
  // Auto: what this platform can have, most common first.
  if (process.platform === 'darwin') return ['h264_videotoolbox'];
  return ['h264_nvenc', 'h264_amf', 'h264_qsv'];
}

/** The encoder renders should use. Never rejects: libx264 is the floor. */
export function pickEncoder(): Promise<VideoEncoder> {
  if (hardwareFailed) return Promise.resolve('libx264');
  chosen ??= (async () => {
    for (const encoder of candidates()) if (await works(encoder)) return encoder;
    return 'libx264' as const;
  })();
  return chosen;
}

/** A hardware encode failed for real: use the CPU from now on. */
export function markHardwareFailed() {
  hardwareFailed = true;
}

/** Tests only. */
export function resetEncoderChoice() {
  chosen = null;
  hardwareFailed = false;
}

/** 60 fps out for a 60 fps source (gameplay looks wrong at half its rate), else 30. RENDER_FPS overrides. */
export function outputFps(sourceFps: number): 30 | 60 {
  if (env.RENDER_FPS === '60') return 60;
  if (env.RENDER_FPS === '30') return 30;
  return sourceFps >= 48 ? 60 : 30;
}
