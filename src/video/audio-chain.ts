/**
 * The audio half of a render.
 *
 * Until this existed the source audio was copied through untouched, so a clip
 * cut from a quiet podcast played at half the volume of everything around it
 * in a feed, and a clip cut mid-sentence started and ended with a click.
 *
 * Order matters and is fixed: clean first (the high-pass and denoise remove
 * what the later stages would otherwise amplify), shape second (EQ and
 * compression), level last (loudness normalisation, then a limiter as a safety
 * net), and fades at the very end so they act on the finished level.
 */
import { env } from '@/lib/env';
import { round } from '@/lib/utils';
import { CommandError, runCommand, type RunOptions } from './process';
import { isAudioProcessed, type AudioSettings } from '@/lib/audio-settings';

export { DEFAULT_AUDIO_SETTINGS, resolveAudioSettings, type AudioSettings } from '@/lib/audio-settings';

/** True peak ceiling. Lossy encoding overshoots, so this sits below 0 dBTP. */
const TRUE_PEAK = -1.5;
const LOUDNESS_RANGE = 11;

/**
 * The cleaning and shaping stages — everything that runs before loudness is
 * measured. Loudness has to be measured *after* these, because compression
 * and EQ change it.
 */
export function preLevelFilters(s: AudioSettings): string[] {
  const out: string[] = [];

  if (s.enhanceVoice) {
    // Rumble, handling noise and desk thumps live below 80 Hz and a voice
    // does not.
    out.push('highpass=f=80');
  }

  if (s.denoise === 'light') out.push('afftdn=nr=10:nf=-45');
  if (s.denoise === 'strong') out.push('afftdn=nr=22:nf=-38');

  if (s.enhanceVoice) {
    // Take out the boxy low-mids, lift the band intelligibility lives in, and
    // compress gently so quiet words are not lost under loud ones.
    out.push('equalizer=f=250:t=q:w=1:g=-2');
    out.push('equalizer=f=3200:t=q:w=1.2:g=2.5');
    out.push('acompressor=threshold=-20dB:ratio=3:attack=8:release=160:makeup=2');
  }

  return out;
}

export interface LoudnessMeasurement {
  inputI: number;
  inputTp: number;
  inputLra: number;
  inputThresh: number;
  targetOffset: number;
}

/**
 * Pull loudnorm's JSON report out of ffmpeg's stderr.
 *
 * Returns null for silence (loudnorm reports -inf) or when there was no audio
 * stream, which is the caller's cue to skip normalisation rather than fail.
 */
export function parseLoudnormReport(stderr: string): LoudnessMeasurement | null {
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start < 0 || end <= start) return null;

  let raw: Record<string, string>;
  try {
    raw = JSON.parse(stderr.slice(start, end + 1));
  } catch {
    return null;
  }

  const num = (key: string) => {
    const v = Number.parseFloat(raw[key]);
    return Number.isFinite(v) ? v : null;
  };
  const inputI = num('input_i');
  const inputTp = num('input_tp');
  const inputLra = num('input_lra');
  const inputThresh = num('input_thresh');
  const targetOffset = num('target_offset');

  // -inf integrated loudness: the clip is silent, and there is nothing to level.
  if (inputI === null || inputTp === null || inputLra === null || inputThresh === null || targetOffset === null) {
    return null;
  }
  if (inputI < -70) return null;

  return { inputI, inputTp, inputLra, inputThresh, targetOffset };
}

/**
 * First pass: measure the clip's loudness after cleaning and shaping.
 *
 * Single-pass loudnorm works by riding the gain continuously, which you can
 * hear on speech as pumping. With the numbers measured up front it can apply
 * one fixed gain instead — the difference between a mastered clip and one
 * that breathes. The cost is one audio-only decode of the clip, which for a
 * minute of audio is well under a second.
 */
export async function measureLoudness(options: {
  inputPath: string;
  start: number;
  duration: number;
  settings: AudioSettings;
} & Pick<RunOptions, 'signal'>): Promise<LoudnessMeasurement | null> {
  const { settings } = options;
  const chain = [
    ...preLevelFilters(settings),
    `loudnorm=I=${settings.targetLufs}:TP=${TRUE_PEAK}:LRA=${LOUDNESS_RANGE}:print_format=json`,
  ].join(',');

  let stderr = '';
  try {
    const result = await runCommand(
      env.FFMPEG_PATH,
      [
        '-hide_banner', '-nostdin',
        '-ss', String(options.start),
        '-t', String(options.duration),
        '-i', options.inputPath,
        // The track the render keeps (see render.ts): the first one.
        '-map', '0:a:0',
        '-af', chain,
        '-f', 'null', '-',
      ],
      { signal: options.signal, timeoutMs: 10 * 60 * 1000, stderrLimit: 256 * 1024 },
    );
    stderr = result.stderr;
  } catch (err) {
    // A source with no audio track makes ffmpeg fail here ("does not contain
    // any stream"). That is not an error for the render: there is simply no
    // audio to level.
    if (err instanceof CommandError) return null;
    throw err;
  }
  return parseLoudnormReport(stderr);
}

/**
 * The full audio filter for a render, or null when nothing needs doing.
 *
 * `measured` comes from measureLoudness. Without it normalisation is left out
 * rather than done in the dynamic single-pass mode — a pumping clip is worse
 * than an un-normalised one.
 */
export function buildAudioFilter(
  settings: AudioSettings,
  durationSec: number,
  measured: LoudnessMeasurement | null,
): string | null {
  if (!isAudioProcessed(settings)) return null;

  const chain = preLevelFilters(settings);

  if (settings.normalize && measured) {
    // loudnorm only applies its single fixed gain (linear mode) when the
    // clip's measured loudness range fits inside the target range; otherwise it
    // silently switches to riding the gain. A quiet stretch with one explosion
    // in it measures above 11 LU, and was coming out a full LU off target. The
    // job here is to set the level, not to flatten dynamics the clip already
    // has — that is what "Enhance voice" is for — so the range target follows
    // the clip's own.
    const range = round(Math.min(50, Math.max(LOUDNESS_RANGE, measured.inputLra + 1)), 1);
    chain.push(
      `loudnorm=I=${settings.targetLufs}:TP=${TRUE_PEAK}:LRA=${range}` +
        `:measured_I=${measured.inputI}:measured_TP=${measured.inputTp}` +
        `:measured_LRA=${measured.inputLra}:measured_thresh=${measured.inputThresh}` +
        `:offset=${measured.targetOffset}:linear=true`,
    );
  }

  // A safety net for gain nothing else is policing: the voice chain's makeup
  // gain when loudness is not being normalised. After a measured loudnorm it
  // is not needed — loudnorm only applies its fixed gain if the true-peak
  // ceiling holds, and limits the peaks itself when it cannot — and it is not
  // free either: measured on a clip whose peaks sat well under its ceiling, it
  // still took 0.2 LU off, landing a -16 target at -16.2 before encoding.
  // `level=0` matters: alimiter otherwise re-levels its own output.
  const normalised = settings.normalize && measured !== null;
  if (settings.enhanceVoice && !normalised) {
    chain.push('alimiter=limit=0.891:attack=5:release=50:level=0');
  }

  // Fades never longer than a third of the clip each, or a short clip would be
  // nothing but fade.
  const maxFade = Math.max(0, durationSec / 3);
  const fadeIn = round(Math.min(settings.fadeInSec, maxFade), 3);
  const fadeOut = round(Math.min(settings.fadeOutSec, maxFade), 3);
  if (fadeIn > 0) chain.push(`afade=t=in:st=0:d=${fadeIn}`);
  if (fadeOut > 0) chain.push(`afade=t=out:st=${round(Math.max(0, durationSec - fadeOut), 3)}:d=${fadeOut}`);

  // loudnorm works internally at 192 kHz and outputs at that rate.
  chain.push('aresample=48000');

  return chain.join(',');
}
