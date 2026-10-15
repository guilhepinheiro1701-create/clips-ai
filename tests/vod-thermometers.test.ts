/**
 * More thermometers than chat, fused into one verdict line: the voice
 * (screams, laughter-like bursts), the AI watching the stream like a clipper,
 * and how much each channel carried a moment.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { measureAudio } from '@/vod/scan';
import { contactSheets, parseWatch, watchAt, watchSeries, watchStep, watchStream, watchUserPrompt, PER_SHEET } from '@/vod/watch';
import { buildTimeline } from '@/vod/timeline';
import { channelShares, findShortsMoments, hypeCurve } from '@/vod/moments';
import { earsFor } from '@/vod/ears';
import { thermometerLine } from '@/vod/analyze';
import { guessStreamKind } from '@/ai/moment-kinds';
import type { AIProvider, JsonCompletionRequest } from '@/ai/providers/types';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hasFfmpeg = spawnSync(FFMPEG, ['-version']).status === 0;
const ff = (args: string[]) => expect(spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args]).status).toBe(0);

describe.skipIf(!hasFfmpeg)('the voice thermometers', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-voice-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('tells a steady low voice from a scream and from laughter-like pulsing', async () => {
    const file = path.join(dir, 'voice.wav');
    // 0-10 s a steady 300 Hz tone; 10-20 s a 3 kHz one (bright); 20-30 s 300 Hz pulsing 5×/s.
    ff([
      '-f', 'lavfi', '-i', 'sine=frequency=300:duration=10',
      '-f', 'lavfi', '-i', 'sine=frequency=3000:duration=10',
      '-f', 'lavfi', '-i', 'sine=frequency=300:duration=10',
      '-filter_complex', "[2:a]volume='0.15+0.85*abs(sin(PI*5*t))':eval=frame[p];[0:a][1:a][p]concat=n=3:v=0:a=1[a]",
      '-map', '[a]', file,
    ]);
    const a = await measureAudio(file);
    const avg = (xs: number[], from: number, to: number) => xs.slice(from, to).reduce((s, x) => s + x, 0) / (to - from);
    expect(a.loudness.length).toBeGreaterThanOrEqual(29);
    expect(avg(a.bright, 11, 19)).toBeGreaterThan(avg(a.bright, 1, 9) + 10);
    expect(avg(a.bursts, 21, 29)).toBeGreaterThan(avg(a.bursts, 1, 9) * 3);
    expect(avg(a.voiced, 1, 9)).toBeGreaterThan(0.3);
    expect(avg(a.voiced, 11, 19)).toBeLessThan(avg(a.voiced, 1, 9));
  });
});

describe('the AI watching', () => {
  it('rates frames, holds them on the timeline and finds the one nearest a moment', () => {
    const times = [0, 20, 40];
    const frames = parseWatch('{"frames":[{"i":12,"interest":9,"tag":"triple kill in kill feed","kind":"clutch"},{"i":13,"interest":2,"tag":"menu","kind":"none"},{"i":99,"interest":5,"tag":"x","kind":"none"}]}', times, 12);
    expect(frames).toEqual([
      { t: 0, interest: 0.9, tag: 'triple kill in kill feed', kind: 'clutch' },
      { t: 20, interest: 0.2, tag: 'menu', kind: null },
    ]);
    const series = watchSeries(frames, 20, 60)!;
    expect(series[5]).toBe(0.9);
    expect(series[18]).toBe(0.2);
    // Nobody watched 0:55: neutral (the median), not dull.
    expect(series[55]).toBe(0.2);
    expect(watchAt(frames, 8, 20)?.tag).toBe('triple kill in kill feed');
    expect(watchStep(6 * 3600, false)).toBe(18);
    expect(watchStep(6 * 3600, true)).toBe(45);
    expect(watchUserPrompt([0, 20], 12, (t) => (t === 0 ? 'streamer loud (+3.0σ)' : 'quiet'))).toBe('Frames 12–13:\n#12 at 0:00 — streamer loud (+3.0σ)\n#13 at 0:20 — quiet');
  });

  it.skipIf(!hasFfmpeg)('cuts the scan into contact sheets and asks a vision model about each, with its ears', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-watchtest-'));
    try {
      const file = path.join(dir, 'scan.mp4');
      ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10:d=120', '-c:v', 'libx264', '-g', '20', file]);
      const sheetDir = await mkdtemp(path.join(dir, 'sheets-'));
      const sheets = await contactSheets(file, sheetDir, 5);
      expect(sheets.length).toBe(2); // 24 frames, 12 a sheet

      const seen: JsonCompletionRequest[] = [];
      const provider: AIProvider = {
        id: 'fake', label: 'Fake', isConfigured: () => true, contextTokens: () => 200_000, supportsVision: async () => true,
        analyzeSegments: async () => [], generateMetadata: async () => ({ title: '', description: '', hook: '', hashtags: [], keywords: [] }),
        completeJson: async (req) => {
          seen.push(req);
          const first = Number(/Frames (\d+)/.exec(req.user)![1]);
          return JSON.stringify({ frames: Array.from({ length: PER_SHEET }, (_, k) => ({ i: first + k, interest: first + k === 3 ? 9 : 2, tag: first + k === 3 ? 'death screen' : 'walking', kind: 'none' })) });
        },
      };
      const result = await watchStream(provider, file, 120, { ears: () => 'chat busy (+4.0σ)' });
      // Two minutes at the hosted rate (one frame every 15 s) is eight frames: one sheet.
      expect(result.stepSec).toBe(15);
      expect(result.sheets).toBe(1);
      expect(result.failedSheets).toBe(0);
      expect(seen[0].images?.[0].mediaType).toBe('image/jpeg');
      expect(seen[0].system).toContain('professional stream clipper');
      expect(seen[0].user).toContain('chat busy (+4.0σ)');
      expect(result.frames.find((f) => f.interest === 0.9)).toMatchObject({ t: 45, tag: 'death screen' });
      expect(result.frames).toHaveLength(8);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it.skipIf(!hasFfmpeg)('watches the liveliest stretch first and stops at the time budget', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-watchbudget-'));
    try {
      const file = path.join(dir, 'scan.mp4');
      ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=2:d=1200', '-c:v', 'libx264', '-g', '4', file]);
      const seen: string[] = [];
      const provider: AIProvider = {
        // A local model: one sheet at a time, one frame every 30 s → 40 frames, 4 sheets.
        id: 'ollama', label: 'Local', isConfigured: () => true, contextTokens: () => 32_768, supportsVision: async () => true,
        analyzeSegments: async () => [], generateMetadata: async () => ({ title: '', description: '', hook: '', hashtags: [], keywords: [] }),
        completeJson: async (req) => {
          seen.push(req.user.split('\n')[0]);
          await new Promise((r) => setTimeout(r, 80));
          const first = Number(/Frames (\d+)/.exec(req.user)![1]);
          return JSON.stringify({ frames: Array.from({ length: PER_SHEET }, (_, k) => ({ i: first + k, interest: 6, tag: 'x', kind: 'none' })) });
        },
      };
      // Something already looks lively at 12:00–18:00 (the third sheet).
      const result = await watchStream(provider, file, 1200, {
        priority: (from, to) => (from < 1000 && to > 750 ? 5 : 0),
        budgetMs: 40,
      });
      expect(result.sheets).toBe(4);
      expect(seen[0]).toMatch(/^Frames 24–/);
      expect(result.skippedSheets).toBe(3);
      expect(result.failedSheets).toBe(0);
      expect(result.frames).toHaveLength(12);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('the fused verdict line', () => {
  const N = 1800;
  const flat = (v: number) => new Array<number>(N).fill(v);
  function stream(withWatch: boolean) {
    const loudness = flat(-25).map((v, i) => v + Math.sin(i * 1.7) * 2);
    const bursts = flat(0.2).map((v, i) => v + Math.abs(Math.sin(i * 0.9)) * 0.05);
    const bright = flat(-18).map((v, i) => v + Math.sin(i * 2.3));
    // At 600 s the streamer laughs (louder, pulsing). At 1200 s nothing is heard, but the AI saw a victory screen.
    for (let i = 600; i < 606; i++) {
      loudness[i] = -14;
      bursts[i] = 0.9;
    }
    const watch = withWatch ? flat(0.2).map((v, i) => (i >= 1195 && i < 1215 ? 0.95 : v)) : null;
    return buildTimeline({ durationSec: N, messages: null, loudness, visual: null, audio: { bright, bursts, voiced: flat(0.5) }, watch });
  }

  it('reads laughter in the voice and lets the AI eye find what nobody heard', () => {
    const timeline = stream(true);
    const curve = hypeCurve(timeline, 7);
    expect(curve.sources).toMatchObject({ chat: false, voice: true, ai: true });
    const { moments } = findShortsMoments(timeline, { minSec: 20, maxSec: 60, target: 4, lagSec: 7, chapters: [], messages: null, watch: { stepSec: 20, frames: [{ t: 1200, interest: 0.95, tag: 'victory screen', kind: 'hype' }] } });
    const peaks = moments.map((m) => m.peak);
    expect(peaks.some((p) => Math.abs(p - 602) <= 8)).toBe(true);
    const victory = moments.find((m) => Math.abs(m.peak - 1205) <= 15)!;
    expect(victory).toBeTruthy();
    expect(victory.signals.watchTag).toBe('victory screen');
    expect(victory.signals.channels?.ai).toBeGreaterThan(0.8);
    const laugh = moments.find((m) => Math.abs(m.peak - 602) <= 8)!;
    expect(laugh.signals.burstZ).toBeGreaterThan(2);
    expect(laugh.signals.channels?.voice).toBeGreaterThan(0.8);

    // Without the AI watching, the silent victory is not found.
    const blind = findShortsMoments(stream(false), { minSec: 20, maxSec: 60, target: 4, lagSec: 7, chapters: [], messages: null });
    expect(blind.moments.some((m) => Math.abs(m.peak - 1205) <= 15)).toBe(false);

    expect(channelShares(curve, 0, 2)).toEqual(channelShares(curve, 0, 2));
    expect(thermometerLine(victory)).toMatch(/what carried it: AI watch \d+%/);
    expect(thermometerLine(victory)).toContain('AI watching saw "victory screen" (10/10)');
    expect(earsFor(timeline, 7, [])(602)).toMatch(/streamer loud.*laughing or cheering bursts/);
  });

  it('names a moment from what the AI saw and from the voice alone', () => {
    const base = { dominant: null, reactionZ: 0, audioZ: 0, motionZ: 0, clipRequests: 0, streamerCall: 0, sustainSec: 0, talkCategory: false, text: '' } as const;
    expect(guessStreamKind({ ...base, seen: { tag: 'death screen', interest: 0.9 } })).toMatchObject({ kind: 'fail', evidence: ['AI saw "death screen"'] });
    expect(guessStreamKind({ ...base, seen: { tag: 'triple kill in kill feed', interest: 0.9 } }).kind).toBe('clutch');
    expect(guessStreamKind({ ...base, bursts: 3 }).kind).toBe('funny');
    expect(guessStreamKind({ ...base, bright: 3, audioZ: 3 }).kind).toBe('shock');
  });
});
