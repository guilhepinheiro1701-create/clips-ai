/**
 * Automatic zoom: choosing the moments, and actually moving the camera.
 *
 * The render test is the one that matters. ffmpeg's `crop` fixes its output
 * size when the filter graph is built, so an animated zoom cannot be a crop —
 * it goes through zoompan, which is easy to configure into something that
 * renders happily and does not move at all. So the assertion is not "it
 * rendered" but "the subject is measurably bigger at the peak than at the
 * start", measured with the face detector.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { NO_ZOOM, planAutoZoom, zoomAt, type ZoomStyle } from '@/ai/zoom';
import { envelopeFromPcm, type EnergyEnvelope } from '@/video/audio-energy';
import { buildZoomExpression, renderClip } from '@/video/render';
import { probeMedia } from '@/video/ffmpeg';
import { getPresetConfig } from '@/lib/captions/presets';
import { nicheProfile } from '@/ai/niche';
import type { RenderSpec } from '@/types';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
let dir: string;

function ffmpeg(args: string[]) {
  const res = spawnSync(FFMPEG, ['-v', 'error', '-y', ...args], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`ffmpeg failed: ${res.stderr}`);
}

/** An envelope that is quiet except for a burst in the middle. */
function envelopeWithBurst(durationSec: number, burstAt: number, burstLen = 1.5): EnergyEnvelope {
  const hz = 20;
  const values = new Float32Array(Math.round(durationSec * hz));
  for (let i = 0; i < values.length; i++) {
    const t = i / hz;
    values[i] = t >= burstAt && t < burstAt + burstLen ? 1 : 0.2;
  }
  return { values, hz, startSec: 0, durationSec };
}

const PUNCHY: ZoomStyle = {
  maxZoom: 1.35, threshold: 0.5, holdSec: 0.6, rampSec: 0.4, minGapSec: 3, maxCoverage: 0.5,
};

describe('choosing when to punch in', () => {
  it('zooms on the loud moment and nowhere else', () => {
    const plan = planAutoZoom({
      start: 0, end: 12, envelope: envelopeWithBurst(12, 5), style: PUNCHY,
    });

    expect(plan.keyframes.length).toBeGreaterThan(2);
    // Quiet before, punched during, back out after.
    expect(zoomAt(plan, 2)).toBeCloseTo(1, 2);
    expect(zoomAt(plan, 5.6)).toBeGreaterThan(1.2);
    expect(zoomAt(plan, 11)).toBeCloseTo(1, 2);
  });

  it('ignores a short spike such as a laugh or a hand on the table', () => {
    const plan = planAutoZoom({
      start: 0, end: 12, envelope: envelopeWithBurst(12, 5, 0.15), style: PUNCHY,
    });
    expect(plan.punches).toEqual([]);
  });

  it('leaves a clip with no dynamics alone', () => {
    const flat: EnergyEnvelope = {
      values: new Float32Array(240).fill(0.6), hz: 20, startSec: 0, durationSec: 12,
    };
    expect(planAutoZoom({ start: 0, end: 12, envelope: flat, style: PUNCHY }).keyframes).toEqual([]);
  });

  it('keeps a calm talking head moving: a punch on a sentence end at least every few seconds', () => {
    const flat: EnergyEnvelope = { values: new Float32Array(1200).fill(0.6), hz: 20, startSec: 0, durationSec: 60 };
    // A sentence of eight words ends every 4 s.
    const words = Array.from({ length: 120 }, (_, i) => ({ w: i % 8 === 7 ? 'fim.' : 'palavra', s: i * 0.5, e: i * 0.5 + 0.4 }));
    const style = { ...nicheProfile('podcast').zoom };
    const plan = planAutoZoom({ start: 0, end: 60, envelope: flat, style, words });
    expect(plan.punches.length).toBeGreaterThanOrEqual(7);
    const marks = [0, ...plan.punches, 60];
    for (let i = 1; i < marks.length; i++) expect(marks[i] - marks[i - 1]).toBeLessThanOrEqual(style.maxQuietSec! + 4);
    // Each lands where a sentence ends, never mid-sentence, and never crowds the one before.
    for (const at of plan.punches) expect(words.some((w) => w.w === 'fim.' && Math.abs(w.e - at) < 0.01)).toBe(true);
    for (let i = 1; i < plan.punches.length; i++) expect(plan.punches[i] - plan.punches[i - 1]).toBeGreaterThanOrEqual(3);
  });

  it('adds no beat punches when the style does not ask for them, or across a scene cut', () => {
    const flat: EnergyEnvelope = { values: new Float32Array(400).fill(0.6), hz: 20, startSec: 0, durationSec: 20 };
    const words = Array.from({ length: 40 }, (_, i) => ({ w: i % 8 === 7 ? 'fim.' : 'x', s: i * 0.5, e: i * 0.5 + 0.4 }));
    expect(planAutoZoom({ start: 0, end: 20, envelope: flat, style: PUNCHY, words }).punches).toEqual([]);
    const cuts = Array.from({ length: 40 }, (_, i) => i * 0.5 + 0.2);
    expect(planAutoZoom({ start: 0, end: 20, envelope: flat, style: { ...PUNCHY, maxQuietSec: 5 }, words, sceneCuts: cuts }).punches).toEqual([]);
  });

  it('does nothing at all when the style disables it', () => {
    const plan = planAutoZoom({
      start: 0, end: 12, envelope: envelopeWithBurst(12, 5), style: NO_ZOOM,
    });
    expect(plan.keyframes).toEqual([]);
  });

  it('keeps a budget, so a loud clip is not zoomed end to end', () => {
    // Loud throughout: every slot clears the trigger.
    const hz = 20;
    const values = new Float32Array(30 * hz);
    for (let i = 0; i < values.length; i++) values[i] = i % 40 < 20 ? 1 : 0.1;
    const plan = planAutoZoom({
      start: 0, end: 30, envelope: { values, hz, startSec: 0, durationSec: 30 },
      style: { ...PUNCHY, minGapSec: 0, maxCoverage: 0.3 },
    });
    expect(plan.coverage).toBeLessThanOrEqual(0.3);
  });

  it('respects the minimum gap between punches', () => {
    const hz = 20;
    const values = new Float32Array(30 * hz).fill(0.1);
    for (const at of [2, 3, 4, 5]) {
      for (let i = 0; i < hz; i++) values[Math.round(at * hz) + i] = 1;
    }
    const plan = planAutoZoom({
      start: 0, end: 30, envelope: { values, hz, startSec: 0, durationSec: 30 },
      style: { ...PUNCHY, minGapSec: 8 },
    });
    expect(plan.punches.length).toBeGreaterThan(0);
    for (let i = 1; i < plan.punches.length; i++) {
      expect(plan.punches[i] - plan.punches[i - 1]).toBeGreaterThanOrEqual(8 - 0.01);
    }
  });

  it('never holds a zoom across a cut', () => {
    // The burst starts at 5s and a cut lands at 5.5s, mid-punch. The punch is
    // not abandoned — it moves to a moment that fits between cuts.
    const span = PUNCHY.rampSec * 2 + PUNCHY.holdSec;
    const cuts = [5.5];
    const plan = planAutoZoom({
      start: 0, end: 12, envelope: envelopeWithBurst(12, 5), style: PUNCHY, sceneCuts: cuts,
    });

    for (const at of plan.punches) {
      for (const cut of cuts) {
        const spansCut = cut > at && cut < at + span;
        expect(spansCut, `punch at ${at}s spans the cut at ${cut}s`).toBe(false);
      }
    }
  });

  it('eases rather than snapping', () => {
    const plan = planAutoZoom({
      start: 0, end: 12, envelope: envelopeWithBurst(12, 5), style: PUNCHY,
    });
    const rampStart = plan.keyframes.find((k) => k.z > 1)!.t - PUNCHY.rampSec;
    // A linear ramp would be exactly halfway at the midpoint; smoothstep is too,
    // but a quarter of the way in it is well below linear.
    const quarter = zoomAt(plan, rampStart + PUNCHY.rampSec * 0.25);
    const linearQuarter = 1 + (PUNCHY.maxZoom - 1) * 0.25;
    expect(quarter).toBeLessThan(linearQuarter);
  });

  it('gives gameplay a harder punch than a podcast', () => {
    expect(nicheProfile('gameplay').zoom.maxZoom).toBeGreaterThan(nicheProfile('podcast').zoom.maxZoom);
    expect(nicheProfile('gameplay').zoom.minGapSec).toBeLessThan(nicheProfile('podcast').zoom.minGapSec);
  });
});

describe('the ffmpeg expression', () => {
  it('holds the last value and eases between keyframes', () => {
    const expr = buildZoomExpression([
      { t: 0, z: 1 }, { t: 1, z: 1.3 }, { t: 2, z: 1 },
    ]);
    expect(expr).toContain('it');
    expect(expr).toContain('lt(it,1)');
    // The eased form, not a straight line.
    expect(expr).toContain('(3-2*');
  });

  it('collapses to a constant when nothing moves', () => {
    expect(buildZoomExpression([{ t: 0, z: 1.2 }])).toBe('1.2');
  });

  it('stays shallow and exact with many keyframes', () => {
    // A hand-made zoom: 80 keyframes alternating 1 and 1.2 every second.
    const kfs = Array.from({ length: 80 }, (_, i) => ({ t: i, z: i % 2 ? 1.2 : 1 }));
    const expr = buildZoomExpression(kfs);

    // ffmpeg gives up on deep nesting; a chain of 80 ifs went past it.
    let depth = 0;
    let max = 0;
    for (const ch of expr) {
      if (ch === '(') max = Math.max(max, ++depth);
      if (ch === ')') depth--;
    }
    expect(depth).toBe(0);
    expect(max).toBeLessThan(30);

    // Same values as the chain: each keyframe exact, halfway between two
    // keyframes halfway between their values, the last held afterwards.
    const evaluate = new Function('it', 'IF', 'lt', `return ${expr.replace(/if\(/g, 'IF(')};`) as (
      it: number,
      IF: (c: boolean, a: number, b: number) => number,
      lt: (a: number, b: number) => boolean,
    ) => number;
    const at = (t: number) => evaluate(t, (c, a, b) => (c ? a : b), (a, b) => a < b);
    for (const k of kfs) expect(at(k.t)).toBeCloseTo(k.z, 6);
    expect(at(10.5)).toBeCloseTo(1.1, 6);
    expect(at(500)).toBeCloseTo(kfs[79].z, 6);
  });
});

describe('rendering it', () => {
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-zoom-'));

    // A white bar of known width on black. Measuring how wide it comes out is
    // a direct read-out of the zoom — no detector, no thresholds, no chance of
    // the measurement failing for reasons of its own.
    ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=1280x720:rate=30:duration=10',
      '-f', 'lavfi', '-i', 'sine=frequency=200:duration=10',
      '-vf', 'drawbox=x=540:y=310:w=200:h=100:color=white@1:t=fill',
      '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast',
      '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', '10', path.join(dir, 'bar.mp4')]);
  }, 180_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('actually makes the subject bigger at the punch', async () => {
    const outputPath = path.join(dir, 'zoomed.mp4');

    const spec: RenderSpec = {
      clipId: 'zoom-test',
      sourceKey: 'test',
      start: 0,
      end: 8,
      aspectRatio: '16:9',
      reframe: null,
      captions: [],
      captionStyle: getPresetConfig('classic'),
      overlays: [],
      watermark: null,
      zoom: 1,
      autoZoom: {
        keyframes: [
          { t: 0, z: 1 }, { t: 3, z: 1 }, { t: 3.6, z: 1.4 },
          { t: 5, z: 1.4 }, { t: 5.6, z: 1 }, { t: 8, z: 1 },
        ],
      },
    };

    await renderClip({
      inputPath: path.join(dir, 'bar.mp4'),
      outputPath,
      spec,
      preset: 'ultrafast',
      sourceWidth: 1280,
      sourceHeight: 720,
    });

    // The clip must still be the length it says it is: zoompan rewrites
    // timestamps, and getting that wrong stretches the video against its audio
    // instead of failing outright.
    const probed = await probeMedia(outputPath);
    expect(probed.durationSec).toBeGreaterThan(7.5);
    expect(probed.durationSec).toBeLessThan(8.5);

    /** Width of the white bar along the middle row, in pixels. */
    const barWidth = (seconds: number): number => {
      const raw = path.join(dir, `f-${seconds}.gray`);
      ffmpeg(['-ss', String(seconds), '-i', outputPath, '-frames:v', '1',
        '-vf', 'scale=640:360', '-pix_fmt', 'gray', '-f', 'rawvideo', raw]);
      const px = readFileSync(raw);
      const row = 180 * 640;
      let count = 0;
      for (let x = 0; x < 640; x++) if (px[row + x] > 128) count++;
      return count;
    };

    const before = barWidth(1);
    const during = barWidth(4.5);

    expect(before, 'the bar should be visible before the punch').toBeGreaterThan(20);
    // 1.4x zoom on a 200px bar in a 1280px frame: 100px at 640 wide, then 140.
    expect(during / before).toBeGreaterThan(1.25);
    expect(during / before).toBeLessThan(1.55);
  }, 240_000);
});

describe('a single short event', () => {
  it('punches in on one brief burst in an otherwise quiet clip', () => {
    // The shape of a gameplay highlight: a quiet stretch, one explosion lasting
    // a second and a half, quiet again. Judging dynamics by the 90th percentile
    // missed it entirely — the burst is under a tenth of the clip, so the 90th
    // percentile is still the quiet bed and the clip was called "flat".
    const hz = 20;
    const duration = 20;
    const values = new Float32Array(duration * hz);
    for (let i = 0; i < values.length; i++) {
      const t = i / hz;
      values[i] = t >= 12 && t < 13.5 ? 1 : 0.03;
    }
    const plan = planAutoZoom({
      start: 0,
      end: duration,
      envelope: { values, hz, startSec: 0, durationSec: duration },
      style: nicheProfile('gameplay').zoom,
    });

    expect(plan.punches).toHaveLength(1);
    expect(plan.punches[0]).toBeGreaterThan(11);
    expect(plan.punches[0]).toBeLessThan(13.5);
  });
});
