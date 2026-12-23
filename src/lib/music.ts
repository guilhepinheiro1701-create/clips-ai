/**
 * A music bed under a clip, ducked while someone speaks.
 *
 * Shared by the editor (which plays the track beside the video) and the
 * renderer (which compiles the same curve into an ffmpeg volume expression),
 * so the preview dips exactly where the export does. The dips come from the
 * word timings rather than from listening to the voice — a sidechain
 * compressor would react to a laugh or a gunshot and cannot be reproduced in
 * a browser, while the words are already known to the millisecond.
 */
import { clamp, round } from '@/lib/utils';
import { toOutputTime } from '@/lib/pauses';

export interface MusicSettings {
  /** A MusicTrack id from the user's library. */
  trackId: string;
  /** 0-1 against the track's own level. 0.15 is what OpusClip defaults to. */
  volume: number;
  /** Lower the music while someone speaks. */
  duck: boolean;
  /** How far it goes down under speech, as a fraction of `volume`. */
  duckLevel: number;
  /** Where in the track the clip starts, seconds. */
  offsetSec: number;
}

export const DEFAULT_MUSIC: Omit<MusicSettings, 'trackId'> = {
  volume: 0.15,
  duck: true,
  duckLevel: 0.35,
  offsetSec: 0,
};

/** Seconds the music takes to dip before a word, and to come back after one. */
export const DUCK_ATTACK = 0.15;
export const DUCK_RELEASE = 0.4;
/** Words closer than this are one stretch of speech: no swell between them. */
const SPEECH_GAP = 0.6;
/** The music fades in and out over these at the clip's ends. */
export const MUSIC_FADE_IN = 0.5;
export const MUSIC_FADE_OUT = 1.5;

export interface TimeRange {
  start: number;
  end: number;
}

export function resolveMusic(value: unknown): MusicSettings | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<MusicSettings>;
  if (typeof v.trackId !== 'string' || !v.trackId) return null;
  return {
    trackId: v.trackId,
    volume: clamp(Number(v.volume ?? DEFAULT_MUSIC.volume) || 0, 0, 1),
    duck: v.duck ?? DEFAULT_MUSIC.duck,
    duckLevel: clamp(Number(v.duckLevel ?? DEFAULT_MUSIC.duckLevel), 0, 1),
    offsetSec: Math.max(0, Number(v.offsetSec ?? 0) || 0),
  };
}

/** Word timings merged into stretches of speech. */
export function speechRanges(words: Array<{ s: number; e: number }>, gap = SPEECH_GAP): TimeRange[] {
  const sorted = words.filter((w) => w.e > w.s).sort((a, b) => a.s - b.s);
  const out: TimeRange[] = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && w.s - last.end <= gap) last.end = Math.max(last.end, w.e);
    else out.push({ start: w.s, end: w.e });
  }
  return out.map((r) => ({ start: round(r.start, 3), end: round(r.end, 3) }));
}

/** 0-1: how far into a dip the music is at `t` (1 = fully ducked). */
export function duckAmount(t: number, ranges: TimeRange[]): number {
  let best = 0;
  for (const r of ranges) {
    const into = clamp((t - (r.start - DUCK_ATTACK)) / DUCK_ATTACK, 0, 1);
    const out = clamp((r.end + DUCK_RELEASE - t) / DUCK_RELEASE, 0, 1);
    best = Math.max(best, Math.min(into, out));
    if (best >= 1) break;
  }
  return best;
}

/** The music's gain at output time `t` of a clip `duration` long, fades included. */
export function musicGain(t: number, music: Pick<MusicSettings, 'volume' | 'duck' | 'duckLevel'>, ranges: TimeRange[], duration: number): number {
  const duck = music.duck ? 1 - (1 - music.duckLevel) * duckAmount(t, ranges) : 1;
  const fadeIn = clamp(t / MUSIC_FADE_IN, 0, 1);
  const fadeOut = clamp((duration - t) / MUSIC_FADE_OUT, 0, 1);
  return music.volume * duck * Math.min(fadeIn, fadeOut);
}

/** 1 in the clear, `level` under speech, over output time `t`: the dip alone. */
export function duckExpression(level: number, ranges: TimeRange[]): string {
  const n = (v: number) => round(v, 3);
  if (!ranges.length) return '1';
  const amount = ranges
    .map((r) => `min(clip((t-${n(r.start - DUCK_ATTACK)})/${DUCK_ATTACK},0,1),clip((${n(r.end + DUCK_RELEASE)}-t)/${DUCK_RELEASE},0,1))`)
    .reduce((acc, term) => `max(${acc},${term})`);
  return `(1-${n(1 - level)}*${amount})`;
}

/**
 * The same curve as an ffmpeg expression over `t`, for
 * `volume=eval=frame:volume='…'`. Ranges are merged first, so a clip of
 * continuous talk is a handful of terms, not one per word.
 */
export function musicGainExpression(
  music: Pick<MusicSettings, 'volume' | 'duck' | 'duckLevel'>,
  ranges: TimeRange[],
  duration: number,
): string {
  const n = (v: number) => round(v, 3);
  const duck = music.duck ? duckExpression(music.duckLevel, ranges) : '1';
  const fades = `min(clip(t/${MUSIC_FADE_IN},0,1),clip((${n(duration)}-t)/${MUSIC_FADE_OUT},0,1))`;
  return `${n(music.volume)}*${duck}*${fades}`;
}

/**
 * Where the music dips, on the output timeline: the clip's speech (clip
 * seconds) with the cut pauses taken out, merged until the render's
 * expression stays a reasonable size — a ten-minute clip of talk is a few
 * dozen stretches, not hundreds. The editor uses the same ranges.
 */
export function musicSpeechRanges(speech: TimeRange[], removed: TimeRange[]): TimeRange[] {
  const words = speech
    .filter((r) => !removed.some((cut) => r.start >= cut.start && r.end <= cut.end))
    .map((r) => ({ s: toOutputTime(r.start, removed), e: toOutputTime(r.end, removed) }));
  let gap = SPEECH_GAP;
  let ranges = speechRanges(words, gap);
  while (ranges.length > 40 && gap < 30) {
    gap *= 2;
    ranges = speechRanges(words, gap);
  }
  return ranges;
}
