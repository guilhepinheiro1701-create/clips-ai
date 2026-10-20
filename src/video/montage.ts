/**
 * A montage: several finished clips joined into one video.
 *
 * Built from the clips' renders, not their sources, so every clip keeps its
 * captions, framing, zoom, music and audio levels exactly as exported. The
 * clips are brought to one size, frame rate and audio format, then either cut
 * straight together or crossfaded (picture and sound together).
 */
import { round } from '@/lib/utils';
import { runFfmpeg, probeMedia } from './ffmpeg';
import { encoderArgs, markHardwareFailed, pickEncoder, type VideoEncoder } from './encoder';
import { CommandCancelledError } from './process';

export type MontageTransition = 'cut' | 'fade';

export interface MontageInput {
  path: string;
  durationSec: number;
  hasAudio: boolean;
}

/** Crossfade length. A clip has to be longer than two of these to take part in one. */
export const MONTAGE_FADE_SEC = 0.4;

/** Output length: the clips end to end, less one fade per join. */
export function montageDuration(inputs: Array<Pick<MontageInput, 'durationSec'>>, transition: MontageTransition): number {
  const total = inputs.reduce((s, i) => s + i.durationSec, 0);
  const overlap = transition === 'fade' ? MONTAGE_FADE_SEC * Math.max(0, inputs.length - 1) : 0;
  return round(Math.max(0, total - overlap), 3);
}

/** The filter graph that joins the inputs; outputs [vout] and [aout]. */
export function montageFilter(
  inputs: MontageInput[],
  opts: { width: number; height: number; fps: number; transition: MontageTransition },
): string {
  const { width: W, height: H, fps } = opts;
  const parts: string[] = [];
  inputs.forEach((input, i) => {
    // Same size (letterboxed if a render somehow differs), frame rate, time
    // base and pixel format: xfade and concat both refuse anything else.
    parts.push(
      `[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`,
    );
    parts.push(
      input.hasAudio
        ? `[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`
        : // A clip without sound still needs its stretch of silence.
          `aevalsrc=0:c=stereo:s=48000:d=${round(input.durationSec, 3)},aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`,
    );
  });

  if (inputs.length === 1) {
    parts.push('[v0]null[vout]', '[a0]anull[aout]');
    return parts.join(';');
  }

  if (opts.transition === 'cut') {
    parts.push(`${inputs.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${inputs.length}:v=1:a=1[vout][aout]`);
    return parts.join(';');
  }

  // Crossfades: each join starts where the joined-so-far video ends, less the fade.
  const F = MONTAGE_FADE_SEC;
  let elapsed = inputs[0].durationSec;
  let v = 'v0';
  let a = 'a0';
  for (let i = 1; i < inputs.length; i++) {
    const offset = round(elapsed - F, 3);
    const vNext = i === inputs.length - 1 ? 'vout' : `vx${i}`;
    const aNext = i === inputs.length - 1 ? 'aout' : `ax${i}`;
    parts.push(`[${v}][v${i}]xfade=transition=fade:duration=${F}:offset=${offset}[${vNext}]`);
    parts.push(`[${a}][a${i}]acrossfade=d=${F}:c1=tri:c2=tri[${aNext}]`);
    elapsed = elapsed + inputs[i].durationSec - F;
    v = vNext;
    a = aNext;
  }
  return parts.join(';');
}

export async function buildMontage(options: {
  paths: string[];
  outputPath: string;
  width: number;
  height: number;
  fps?: number;
  transition: MontageTransition;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}): Promise<{ durationSec: number }> {
  const inputs: MontageInput[] = [];
  for (const p of options.paths) {
    const probe = await probeMedia(p, { signal: options.signal });
    inputs.push({ path: p, durationSec: probe.durationSec, hasAudio: probe.hasAudio });
  }
  // A clip too short to fade in and out of is cut to instead.
  const transition: MontageTransition =
    options.transition === 'fade' && inputs.every((i) => i.durationSec > MONTAGE_FADE_SEC * 2.5) ? 'fade' : 'cut';
  const fps = options.fps ?? 30;
  const filter = montageFilter(inputs, { width: options.width, height: options.height, fps, transition });
  const durationSec = montageDuration(inputs, transition);

  const argsFor = (encoder: VideoEncoder) => [
    ...inputs.flatMap((i) => ['-i', i.path]),
    '-filter_complex', filter,
    '-map', '[vout]',
    '-map', '[aout]',
    ...encoderArgs(encoder, { quality: 'final', crf: 20, preset: 'veryfast' }),
    '-movflags', '+faststart',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '48000',
    '-ac', '2',
    options.outputPath,
  ];
  const run = (enc: VideoEncoder) =>
    runFfmpeg(argsFor(enc), {
      signal: options.signal,
      totalDurationSec: durationSec,
      onProgress: options.onProgress ? (p) => options.onProgress!(p.fraction) : undefined,
      timeoutMs: 2 * 60 * 60 * 1000,
    });
  const encoder = await pickEncoder();
  try {
    await run(encoder);
  } catch (err) {
    if (encoder === 'libx264' || err instanceof CommandCancelledError || options.signal?.aborted) throw err;
    markHardwareFailed();
    await run('libx264');
  }
  return { durationSec };
}
