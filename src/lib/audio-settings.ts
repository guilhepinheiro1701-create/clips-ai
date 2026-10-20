/**
 * Audio settings shared by the editor and the renderer.
 *
 * Kept apart from the ffmpeg code on purpose: the editor imports these, and
 * anything reaching for child_process cannot be bundled for the browser.
 */
import { clamp } from '@/lib/utils';
import { resolveMusic, type MusicSettings } from '@/lib/music';

export type DenoiseLevel = 'off' | 'light' | 'strong';

export interface AudioSettings {
  /** Bring the clip to a fixed loudness, measured, so every clip plays alike. */
  normalize: boolean;
  /** Integrated loudness target in LUFS. -14 is what the big platforms play at. */
  targetLufs: number;
  /** Spectral noise reduction. Off by default: it smears music and game audio. */
  denoise: DenoiseLevel;
  /** High-pass, presence EQ and gentle compression — tuned for a speaking voice. */
  enhanceVoice: boolean;
  /** Seconds. Short fades are what stop a cut from clicking. */
  fadeInSec: number;
  fadeOutSec: number;
  /** A track from the music library under the clip, ducked under speech. */
  music?: MusicSettings | null;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  normalize: true,
  targetLufs: -14,
  denoise: 'off',
  enhanceVoice: false,
  // Long enough to remove the click of a hard cut, short enough that nobody
  // hears a fade on the first word.
  fadeInSec: 0.05,
  fadeOutSec: 0.25,
  music: null,
};

/** Loudness targets people actually pick between. */
export const LOUDNESS_TARGETS = [
  { value: -14, label: 'Social (-14 LUFS)' },
  { value: -16, label: 'Podcast (-16 LUFS)' },
  { value: -11, label: 'Loud (-11 LUFS)' },
] as const;

export function resolveAudioSettings(partial: Partial<AudioSettings> | null | undefined): AudioSettings {
  const merged = { ...DEFAULT_AUDIO_SETTINGS, ...(partial ?? {}) };
  return {
    normalize: Boolean(merged.normalize),
    targetLufs: clamp(Number(merged.targetLufs) || DEFAULT_AUDIO_SETTINGS.targetLufs, -24, -8),
    denoise: (['off', 'light', 'strong'] as const).includes(merged.denoise) ? merged.denoise : 'off',
    enhanceVoice: Boolean(merged.enhanceVoice),
    fadeInSec: clamp(Number(merged.fadeInSec) || 0, 0, 3),
    fadeOutSec: clamp(Number(merged.fadeOutSec) || 0, 0, 3),
    music: resolveMusic(merged.music),
  };
}

/** Whether the chain would change the audio at all. */
export function isAudioProcessed(s: AudioSettings): boolean {
  return s.normalize || s.denoise !== 'off' || s.enhanceVoice || s.fadeInSec > 0 || s.fadeOutSec > 0;
}

