/**
 * A six-hour stream that changes activity — an intro screen, a react, a
 * Minecraft session, a CS2 match block, just chatting — read with no
 * chapters (Kick sends none) and, as when Kick's chat cannot be fetched, no
 * chat. A user ran exactly this and got one "period": the first thirty
 * minutes. Long mode must find the activities, and Shorts mode the moments.
 */
import { describe, expect, it } from 'vitest';
import { buildTimeline } from '@/vod/timeline';
import { findLongPeriods } from '@/vod/periods';
import { findShortsMoments } from '@/vod/moments';
import { SIG_H, SIG_W } from '@/vod/scan';

const H = 3600;
const DURATION = 6 * H;
type Act = { from: number; to: number; name: string; look: number; texture: number; loud: number; still?: boolean };
const ACTS: Act[] = [
  { from: 0, to: 600, name: 'intro', look: 30, texture: 0, loud: -45, still: true },
  { from: 600, to: 1.5 * H, name: 'react', look: 200, texture: 40, loud: -22 },
  { from: 1.5 * H, to: 3 * H, name: 'minecraft', look: 110, texture: 70, loud: -24 },
  { from: 3 * H, to: 5 * H, name: 'cs2', look: 70, texture: 25, loud: -21 },
  { from: 5 * H, to: DURATION, name: 'chatting', look: 160, texture: 10, loud: -23 },
];
/** Loud bursts inside each act — the moments. */
const BURSTS = [1800, 2900, 4000, 6500, 8200, 9900, 11500, 13300, 15100, 16900, 19000, 20500];

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

function sixHours(introMusic = false) {
  const rand = rng(7);
  const loudness: number[] = [];
  for (let t = 0; t < DURATION; t++) {
    const act = ACTS.find((a) => t >= a.from && t < a.to)!;
    let db = (act.name === 'intro' && introMusic ? -20 : act.loud) + (rand() - 0.5) * 6;
    if (BURSTS.some((b) => t >= b && t < b + 6)) db = -6;
    loudness.push(db);
  }
  const frames: Uint8Array[] = [];
  const stepSec = 2;
  for (let t = 0; t < DURATION; t += stepSec) {
    const act = ACTS.find((a) => t >= a.from && t < a.to)!;
    const f = new Uint8Array(SIG_W * SIG_H);
    for (let k = 0; k < f.length; k++) {
      const pattern = ((k * 37 + act.look) % 97) / 97;
      const jitter = act.still ? 0 : (rand() - 0.5) * act.texture;
      f[k] = Math.max(0, Math.min(255, Math.round(act.look * 0.6 + pattern * 80 + jitter)));
    }
    frames.push(f);
  }
  return buildTimeline({ durationSec: DURATION, messages: null, loudness, visual: { stepSec, frames }, viewerClips: null });
}

describe('a six-hour stream with several activities, no chapters, no chat', () => {
  const timeline = sixHours();

  it('long mode finds the activities, not just the start', () => {
    const { moments } = findLongPeriods(timeline, { minSec: 600, maxSec: 1800, target: 6, lagSec: 7, chapters: [], messages: null });
    const acts = new Set(moments.map((m) => ACTS.find((a) => (m.start + m.end) / 2 >= a.from && (m.start + m.end) / 2 < a.to)!.name));
    // eslint-disable-next-line no-console
    console.log(moments.map((m) => `${(m.start / 60).toFixed(0)}–${(m.end / 60).toFixed(0)}min`).join(', '));
    expect(moments.length).toBeGreaterThanOrEqual(4);
    for (const name of ['react', 'minecraft', 'cs2', 'chatting']) expect(acts).toContain(name);
    // The intro screen is not a video.
    expect(moments.every((m) => m.start >= 600 - 30)).toBe(true);
    // No period crosses from one activity into the next.
    for (const m of moments) {
      const a = ACTS.find((x) => m.start >= x.from - 60 && m.start < x.to)!;
      expect(m.end).toBeLessThanOrEqual(a.to + 60);
    }
  });

  it('shorts mode finds the loud moments across the whole stream', () => {
    const { moments } = findShortsMoments(timeline, { minSec: 20, maxSec: 60, target: 12, lagSec: 7, chapters: [], messages: null, viewerClips: [] });
    const hit = BURSTS.filter((b) => moments.some((m) => m.start <= b + 3 && m.end >= b));
    expect(hit.length).toBeGreaterThanOrEqual(10);
  });

  it('does not take a "starting soon" screen with music for a video', () => {
    const { moments } = findLongPeriods(sixHours(true), { minSec: 600, maxSec: 1800, target: 8, lagSec: 7, chapters: [], messages: null });
    expect(moments.length).toBeGreaterThanOrEqual(4);
    expect(moments.every((m) => m.start >= 600 - 30)).toBe(true);
  });
});
