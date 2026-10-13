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
    return { minSec: preset.min, maxSec: preset.max, target };
  }
  const preset = DURATION_PRESETS[options.durationPreset] ?? DURATION_PRESETS['30-60'];
  // Stream Shorts run a little shorter at the bottom: a reaction clip can be
  // complete in twenty seconds where a talking point cannot.
  return { minSec: Math.max(15, Math.round(preset.min * 0.7)), maxSec: preset.max, target };
}

export function newVodState(info: VodState['info'], mode: VodMode): VodState {
  return { info, mode, chat: null, lagSec: null, lagMeasured: false, chart: null, moments: [], sections: [] };
}
