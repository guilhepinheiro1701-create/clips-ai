import { describe, expect, it } from 'vitest';
import { buildTimeline } from '@/vod/timeline';
import { findLongPeriods, visualNovelty } from '@/vod/periods';
import type { ChatMessage, VodChapter } from '@/vod/types';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type Look = 'starting' | 'cam' | 'brb' | 'game' | 'lobby' | 'react';

/**
 * Four hours of an evening stream, each stretch with its own look, loudness
 * and chat:
 *   0–10 min   "starting soon" card        quiet, still
 *   10–40      just chatting                normal chat
 *   40–45      "be right back" card         silent, still
 *   45–75      a match                      busy chat, several big moments
 *   75–80      lobby
 *   80–110     another match                ordinary
 *   110–140    reacting to a video          chat laughing the whole time
 *   140–240    grinding                     chat half asleep
 */
function eveningStream() {
  const rand = rng(11);
  const duration = 240 * 60;
  const plan: Array<{ from: number; to: number; look: Look; rate: number; db: number; laugh: number; peaks: number[] }> = [
    { from: 0, to: 10, look: 'starting', rate: 1.2, db: -45, laugh: 0, peaks: [] },
    { from: 10, to: 40, look: 'cam', rate: 2, db: -28, laugh: 0.03, peaks: [] },
    { from: 40, to: 45, look: 'brb', rate: 0.8, db: -60, laugh: 0, peaks: [] },
    { from: 45, to: 75, look: 'game', rate: 3.5, db: -27, laugh: 0.1, peaks: [50, 58, 63, 70] },
    { from: 75, to: 80, look: 'lobby', rate: 2, db: -30, laugh: 0.02, peaks: [] },
    { from: 80, to: 110, look: 'game', rate: 2.2, db: -28, laugh: 0.04, peaks: [95] },
    { from: 110, to: 140, look: 'react', rate: 4, db: -27, laugh: 0.35, peaks: [118, 126, 133] },
    { from: 140, to: 240, look: 'game', rate: 1.1, db: -31, laugh: 0.02, peaks: [] },
  ];
  const base: Record<Look, number[]> = {
    starting: Array.from({ length: 144 }, (_, i) => 30 + (i % 16) * 2),
    cam: Array.from({ length: 144 }, (_, i) => 90 + ((i * 3) % 40)),
    brb: Array.from({ length: 144 }, () => 15),
    game: Array.from({ length: 144 }, (_, i) => 140 + ((i * 7) % 60) - (i > 100 ? 40 : 0)),
    lobby: Array.from({ length: 144 }, (_, i) => 200 - (i % 9) * 5),
    react: Array.from({ length: 144 }, (_, i) => (i % 16 < 11 ? 230 : 70)),
  };
  const jitter: Record<Look, number> = { starting: 0, cam: 4, brb: 0, game: 18, lobby: 3, react: 10 };

  const messages: ChatMessage[] = [];
  const loudness: number[] = [];
  const frames: Uint8Array[] = [];
  for (let t = 0; t < duration; t++) {
    const seg = plan.find((p) => t >= p.from * 60 && t < p.to * 60)!;
    const n = Math.floor(seg.rate + rand() * 1.6 - 0.3);
    for (let k = 0; k < n; k++) {
      const funny = rand() < seg.laugh;
      messages.push({ t: t + rand(), user: `u${Math.floor(rand() * 4000)}`, text: funny ? 'KEKW' : 'ok' });
    }
    let db = seg.db + (rand() - 0.5) * 3;
    for (const p of seg.peaks) {
      if (t >= p * 60 && t < p * 60 + 4) db += 10;
      if (t >= p * 60 + 7 && t < p * 60 + 20) {
        for (let k = 0; k < 14; k++) messages.push({ t: t + rand(), user: `v${Math.floor(rand() * 6000)}`, text: 'OMEGALUL' });
      }
    }
    loudness.push(db);
    if (t % 2 === 0) {
      frames.push(Uint8Array.from(base[seg.look].map((v) => Math.max(0, Math.min(255, v + (rand() - 0.5) * 2 * jitter[seg.look])))));
    }
  }
  messages.sort((a, b) => a.t - b.t);
  const chapters: VodChapter[] = [
    { start: 0, end: 45 * 60, title: 'Just Chatting' },
    { start: 45 * 60, end: 110 * 60, title: 'VALORANT' },
    { start: 110 * 60, end: 140 * 60, title: 'Just Chatting' },
    { start: 140 * 60, end: duration, title: 'VALORANT' },
  ];
  return { duration, messages, loudness, frames, chapters };
}

describe('long-video periods', () => {
  const s = eveningStream();
  const timeline = buildTimeline({
    durationSec: s.duration,
    messages: s.messages,
    loudness: s.loudness,
    visual: { stepSec: 2, frames: s.frames },
  });

  it('sees where the picture changes', () => {
    const sig = timeline.signature!;
    const coarse = Array.from({ length: Math.ceil(sig.length / 10) }, (_, i) => sig[i * 10]);
    const novelty = visualNovelty(coarse, 6);
    const at = (min: number) => Math.max(...novelty.slice(min * 6 - 2, min * 6 + 3));
    expect(at(75)).toBeGreaterThan(at(60) * 4);
    expect(at(110)).toBeGreaterThan(at(100) * 4);
  });

  it('cuts the evening into its real periods and keeps the few that held the room', () => {
    const { moments, boundaries } = findLongPeriods(timeline, {
      minSec: 6 * 60, maxSec: 40 * 60, target: 3, lagSec: 8, chapters: s.chapters, messages: s.messages,
    });

    for (const edge of [45, 75, 80, 110, 140]) {
      expect(boundaries.some((b) => Math.abs(b - edge * 60) <= 60)).toBe(true);
    }

    const ranges = moments.map((m) => [Math.round(m.start / 60), Math.round(m.end / 60)]);
    // The busy match and the react, as whole periods (to within a minute).
    const has = (a: number, b: number) => ranges.some(([x, y]) => Math.abs(x - a) <= 1 && Math.abs(y - b) <= 1);
    expect(has(45, 75)).toBe(true);
    expect(has(110, 140)).toBe(true);
    // None of it is the "be right back" card, the starting screen or the grind.
    for (const [x, y] of ranges) {
      expect(x >= 10).toBe(true);
      expect(y <= 145).toBe(true);
    }
    // The best two come first.
    const firstTwo = ranges.slice(0, 2).map(([x]) => x).sort((a, b) => a - b);
    expect(firstTwo).toEqual([45, 110]);
    expect(moments[0].label).toBeTruthy();
  });

  it('finds few periods on a flat stream, and says so by returning few', () => {
    const rand = rng(3);
    const duration = 3 * 3600;
    const messages: ChatMessage[] = [];
    for (let t = 0; t < duration; t++) if (rand() < 0.8) messages.push({ t, user: `u${Math.floor(rand() * 500)}`, text: 'ok' });
    const flat = buildTimeline({
      durationSec: duration,
      messages,
      loudness: Array.from({ length: duration }, () => -30 + (rand() - 0.5) * 2),
      visual: { stepSec: 2, frames: Array.from({ length: duration / 2 }, () => Uint8Array.from({ length: 144 }, () => 120 + Math.floor(rand() * 6))) },
    });
    const { moments } = findLongPeriods(flat, {
      minSec: 6 * 60, maxSec: 40 * 60, target: 4, lagSec: 8, chapters: [], messages,
    });
    expect(moments.length).toBeGreaterThanOrEqual(1);
    expect(moments.length).toBeLessThanOrEqual(2);
    for (const m of moments) expect(m.end - m.start).toBeLessThanOrEqual(40 * 60 + 1);
  });
});
