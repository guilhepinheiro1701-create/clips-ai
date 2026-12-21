/**
 * Sound effects under a clip: a whoosh on each auto-zoom punch-in and a soft
 * pop when a highlighted word appears, the two sounds short-form editors lay
 * on every cut.
 *
 * Shared by the editor (which plays them beside the video) and the renderer
 * (which mixes them under the voice), so the preview sounds like the export.
 * They come from what the clip already has: the zoom keyframes and the
 * captions' emphasised words. The sounds themselves are public/sfx/*.wav,
 * made by scripts/make-sfx.mjs.
 */
import { round } from '@/lib/utils';
import { toOutputTime } from '@/lib/pauses';

export type SfxSound = 'whoosh' | 'pop';

export interface SfxEvent {
  /** When the sound file starts, clip seconds (before pauses are cut). */
  t: number;
  sound: SfxSound;
  /** Gain against the file's own level. */
  gainDb: number;
}

/** Where each sound lives: a URL path for the editor, and under public/ for the renderer. */
export const SFX_FILES: Record<SfxSound, string> = {
  whoosh: '/sfx/whoosh.wav',
  pop: '/sfx/pop.wav',
};

/** Seconds from a file's start to its loudest point (scripts/make-sfx.mjs). */
export const SFX_PEAK: Record<SfxSound, number> = { whoosh: 0.31, pop: 0.01 };

/** Under the voice, not over it. */
export const WHOOSH_GAIN_DB = -9;
export const POP_GAIN_DB = -15;
/** At most one pop this often: every few seconds reads as a tic. */
export const POP_MIN_GAP_SEC = 6;
/** A pop this close to a whoosh would muddy both. */
const POP_CLEAR_OF_WHOOSH_SEC = 0.7;

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * The sounds for one clip. Zoom keyframes are clip seconds (the auto-zoom
 * plan); cues carry the caption timing and which words are emphasised.
 */
export function planSfx(input: {
  zoomKeyframes?: Array<{ t: number; z: number }> | null;
  cues?: Array<{ start: number; end: number; emphasis?: number[] }> | null;
  duration: number;
}): SfxEvent[] {
  const events: SfxEvent[] = [];
  const keys = input.zoomKeyframes ?? [];

  // A whoosh for every punch in: its peak on the middle of the ramp up.
  const peaks: number[] = [];
  for (let i = 0; i + 1 < keys.length; i++) {
    const [a, b] = [keys[i], keys[i + 1]];
    if (a.z <= 1.001 && b.z > 1.02 && b.t > a.t) {
      const peak = (a.t + b.t) / 2;
      peaks.push(peak);
      events.push({ t: round(Math.max(0, peak - SFX_PEAK.whoosh), 3), sound: 'whoosh', gainDb: WHOOSH_GAIN_DB });
    }
  }

  // A pop when a highlighted word comes on screen, sparingly.
  let lastPop = -Infinity;
  for (const cue of input.cues ?? []) {
    if (!cue.emphasis?.length) continue;
    const at = cue.start;
    if (at < 0.3 || at >= input.duration - 0.2) continue;
    if (at - lastPop < POP_MIN_GAP_SEC) continue;
    if (peaks.some((p) => Math.abs(p - at) < POP_CLEAR_OF_WHOOSH_SEC)) continue;
    events.push({ t: round(Math.max(0, at - SFX_PEAK.pop), 3), sound: 'pop', gainDb: POP_GAIN_DB });
    lastPop = at;
  }

  return events.filter((e) => e.t < input.duration).sort((a, b) => a.t - b.t);
}

/**
 * The events on the output timeline, with cut pauses taken out: a sound that
 * would start inside a removed stretch is dropped, the rest move up.
 */
export function sfxInOutput(events: SfxEvent[], removed: Array<{ start: number; end: number }>): SfxEvent[] {
  return events
    .filter((e) => !removed.some((r) => e.t > r.start && e.t < r.end))
    .map((e) => ({ ...e, t: toOutputTime(e.t, removed) }));
}
