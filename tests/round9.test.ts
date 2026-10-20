/**
 * Round 9: music under a clip, ducked where the words are — the same curve
 * in the editor (JS) and in the export (an ffmpeg expression).
 */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  duckAmount,
  musicGain,
  musicGainExpression,
  musicSpeechRanges,
  resolveMusic,
  speechRanges,
} from '@/lib/music';
import { resolveAudioSettings } from '@/lib/audio-settings';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hasFfmpeg = spawnSync(FFMPEG, ['-version']).status === 0;

const music = { volume: 0.2, duck: true, duckLevel: 0.25 };

describe('music ducking', () => {
  it('merges words into stretches of speech and dips over them', () => {
    const ranges = speechRanges([
      { s: 1, e: 1.4 },
      { s: 1.5, e: 2 },
      { s: 5, e: 6 },
    ]);
    expect(ranges).toEqual([
      { start: 1, end: 2 },
      { start: 5, end: 6 },
    ]);
    expect(duckAmount(0.5, ranges)).toBe(0);
    expect(duckAmount(0.925, ranges)).toBeCloseTo(0.5, 5); // halfway into the attack
    expect(duckAmount(1.5, ranges)).toBe(1);
    expect(duckAmount(2.2, ranges)).toBeCloseTo(0.5, 5); // halfway through the release
    expect(duckAmount(3.5, ranges)).toBe(0);
    // Faded in at the start and out at the end, ducked to a quarter under speech.
    expect(musicGain(0, music, ranges, 10)).toBe(0);
    expect(musicGain(3.5, music, ranges, 10)).toBeCloseTo(0.2, 6);
    expect(musicGain(1.5, music, ranges, 10)).toBeCloseTo(0.05, 6);
    expect(musicGain(9.25, music, ranges, 10)).toBeCloseTo(0.1, 6);
    expect(musicGain(1.5, { ...music, duck: false }, ranges, 10)).toBeCloseTo(0.2, 6);
  });

  it('follows the cuts: speech inside a removed pause disappears and later speech moves earlier', () => {
    const out = musicSpeechRanges(
      [
        { start: 1, end: 2 },
        { start: 3, end: 3.5 },
        { start: 6, end: 7 },
      ],
      [{ start: 2.5, end: 4 }],
    );
    expect(out).toEqual([
      { start: 1, end: 2 },
      { start: 4.5, end: 5.5 },
    ]);
  });

  it('keeps the expression small on a long clip of talk', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ start: i * 2, end: i * 2 + 1 }));
    expect(musicSpeechRanges(many, []).length).toBeLessThanOrEqual(40);
  });

  it('reads stored settings safely', () => {
    expect(resolveMusic(null)).toBeNull();
    expect(resolveMusic({ trackId: '' })).toBeNull();
    expect(resolveMusic({ trackId: 't1', volume: 3 })).toMatchObject({ trackId: 't1', volume: 1, duck: true, duckLevel: 0.35 });
    expect(resolveAudioSettings({ music: { trackId: 't1' } as never }).music).toMatchObject({ trackId: 't1', volume: 0.15 });
    expect(resolveAudioSettings({}).music).toBeNull();
  });

  it.runIf(hasFfmpeg)('ffmpeg applies the same gain the editor plays', () => {
    const ranges = [{ start: 2, end: 3 }];
    const expr = musicGainExpression(music, ranges, 6);
    // A full-scale square-ish tone through the expression; measure the peak in small windows.
    const at = [0.25, 1, 1.7, 2.5, 3.2, 4.5, 5.5];
    for (const t of at) {
      const r = spawnSync(
        FFMPEG,
        [
          '-hide_banner', '-nostdin', '-f', 'lavfi', '-i', 'aevalsrc=0.9*sgn(sin(2*PI*220*t)):s=48000:d=6',
          '-af', `volume=eval=frame:volume='${expr}',atrim=start=${t - 0.01}:end=${t + 0.01},astats=metadata=0:reset=0`,
          '-f', 'null', '-',
        ],
        { encoding: 'utf8' },
      );
      const peak = Number(/Peak level dB: (-?[\d.]+|-inf)/.exec(r.stderr)?.[1] ?? NaN);
      const measured = Math.pow(10, peak / 20) / 0.9;
      expect(measured).toBeCloseTo(musicGain(t, music, ranges, 6), 2);
    }
  });
});
