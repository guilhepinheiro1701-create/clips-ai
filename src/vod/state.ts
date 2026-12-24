/**
 * Reading the VOD state off a Video row, and the clip bounds a VOD project
 * uses. Kept apart from the worker so the API and the UI can use them too.
 */
import { DURATION_PRESETS, LONG_DURATION_PRESETS, type ProcessingOptions } from '@/types';
import type { VodMode, VodState } from './types';

export function readVodState(json: unknown): VodState | null {
  if (!json || typeof json !== 'object') return null;
  const s = json as Partial<VodState>;
  if (!s.info || (s.mode !== 'shorts' && s.mode !== 'long')) return null;
  return {
    info: s.info,
    mode: s.mode,
    chat: s.chat ?? null,
    lagSec: s.lagSec ?? null,
    lagMeasured: s.lagMeasured ?? false,
    chart: s.chart ?? null,
    moments: Array.isArray(s.moments) ? s.moments : [],
    sections: Array.isArray(s.sections) ? s.sections : [],
    // Written after the first scan. Left out, an added piece forgets the quality
    // of the others and the map of the live never shows.
    ...(Array.isArray(s.viewerClips) ? { viewerClips: s.viewerClips } : {}),
    ...(s.quality ? { quality: s.quality } : {}),
    ...(s.watch ? { watch: s.watch } : {}),
    ...(Array.isArray(s.activities) ? { activities: s.activities } : {}),
  };
}

/**
 * Clip length bounds and how many clips, for a VOD.
 * Shorts use the ordinary duration preset; long videos their own, in minutes.
 * `target` is null for "auto", which depends on the stream's length.
 */
export function vodBounds(mode: VodMode, options: ProcessingOptions): { minSec: number; maxSec: number; target: number | null } {
  const target = options.clipCount === 'auto' ? null : Number(options.clipCount) || null;
  if (mode === 'long') {
    const preset = LONG_DURATION_PRESETS[options.longDurationPreset ?? '10-30'] ?? LONG_DURATION_PRESETS['10-30'];
    // A learning preset may set the length in minutes (lib/preset-params.ts).
    const minSec = options.long?.minMin ? options.long.minMin * 60 : preset.min;
    const maxSec = Math.max(minSec + 60, options.long?.maxMin ? options.long.maxMin * 60 : preset.max);
    return { minSec, maxSec, target };
  }
  const preset = DURATION_PRESETS[options.durationPreset] ?? DURATION_PRESETS['15-45'];
  // Stream Shorts run a little shorter at the bottom: a reaction clip can be
  // complete in twenty seconds where a talking point cannot.
  // A learning preset's own seconds come as they are (applyPresetParams).
  const own = options.learningPreset && (options.minDurationSec !== preset.min || options.maxDurationSec !== preset.max);
  if (own) return { minSec: options.minDurationSec, maxSec: options.maxDurationSec, target };
  return { minSec: Math.max(12, Math.round(preset.min * 0.7)), maxSec: preset.max, target };
}

export function newVodState(info: VodState['info'], mode: VodMode): VodState {
  return { info, mode, chat: null, lagSec: null, lagMeasured: false, chart: null, moments: [], sections: [] };
}
