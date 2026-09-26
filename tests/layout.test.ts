/**
 * Split layouts: the geometry, and a real render of one.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rm } from 'node:fs/promises';
import { mkdtempSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { gameCrop, resolveLayout, splitPanels, type ClipLayout } from '@/lib/layout';
import { renderClip, renderPoster } from '@/video/render';
import { probeMedia } from '@/video/ffmpeg';
import { getPresetConfig } from '@/lib/captions/presets';
import type { RenderSpec } from '@/types';

const CAM = { x: 936, y: 436, w: 320, h: 260 };
const SPLIT: ClipLayout = { kind: 'split', cam: CAM, camShare: 0.36, camPosition: 'top' };

describe('resolveLayout', () => {
  it('turns anything unusable into full frame', () => {
    expect(resolveLayout(null, '9:16', 1280, 720)).toEqual({ kind: 'full' });
    expect(resolveLayout({ kind: 'split' }, '9:16', 1280, 720)).toEqual({ kind: 'full' });
    expect(resolveLayout({ kind: 'nonsense' }, '9:16', 1280, 720)).toEqual({ kind: 'full' });
  });

  it('only splits a vertical canvas', () => {
    expect(resolveLayout(SPLIT, '1:1', 1280, 720)).toEqual({ kind: 'full' });
    expect(resolveLayout(SPLIT, '16:9', 1280, 720)).toEqual({ kind: 'full' });
    expect(resolveLayout(SPLIT, '9:16', 1280, 720).kind).toBe('split');
  });

  it('clips a cam region that runs off the source', () => {
    const l = resolveLayout({ ...SPLIT, cam: { x: 1100, y: 600, w: 400, h: 300 } }, '9:16', 1280, 720);
    if (l.kind !== 'split') throw new Error('expected split');
    expect(l.cam.x + l.cam.w).toBeLessThanOrEqual(1280);
    expect(l.cam.y + l.cam.h).toBeLessThanOrEqual(720);
  });

  it('drops a cam region that is not in the source at all', () => {
    // A cam found on a 1080p upload, applied after the source became 720p.
    expect(resolveLayout({ ...SPLIT, cam: { x: 1500, y: 800, w: 400, h: 300 } }, '9:16', 1280, 720)).toEqual({
      kind: 'full',
    });
  });
});

describe('splitPanels', () => {
  it('divides the canvas into even heights that add up', () => {
    const p = splitPanels(SPLIT as Extract<ClipLayout, { kind: 'split' }>, '9:16');
    expect(p.camHeight % 2).toBe(0);
    expect(p.gameHeight % 2).toBe(0);
    expect(p.camHeight + p.gameHeight).toBe(1920);
    expect(p.width).toBe(1080);
  });
});

describe('gameCrop', () => {
  const panels = splitPanels(SPLIT as Extract<ClipLayout, { kind: 'split' }>, '9:16');

  it('keeps the webcam out of the game panel', () => {
    // Centred on the source, the crop ran to x=956 — 20px into a cam that
    // starts at 936, which showed as a dark strip down the side of the game.
    const crop = gameCrop(1280, 720, panels, 640, CAM);
    expect(crop.x + crop.w).toBeLessThanOrEqual(CAM.x);
  });

  it('uses the full height and the panel shape', () => {
    const crop = gameCrop(1280, 720, panels, 640, CAM);
    expect(crop.h).toBe(720);
    expect(crop.w / crop.h).toBeCloseTo(panels.width / panels.gameHeight, 2);
  });

  it('stays put when there is no room to get clear of the cam', () => {
    // A cam in the middle of the frame: moving either way cannot clear it.
    const wide = { x: 400, y: 0, w: 480, h: 200 };
    const crop = gameCrop(1280, 720, panels, 640, wide);
    expect(crop.x).toBe(Math.round(640 - crop.w / 2));
  });
});

// ---------------------------------------------------------------------------

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hasFfmpeg = spawnSync(FFMPEG, ['-version']).status === 0;
let dir: string;

const FACE =
  "format=gray,geq=lum='if(lt(((X-200)/110)*((X-200)/110)+((Y-205)/140)*((Y-205)/140),1),200,45)'," +
  'drawbox=x=140:y=150:w=45:h=22:color=black@1:t=fill,drawbox=x=215:y=150:w=45:h=22:color=black@1:t=fill,' +
  'drawbox=x=165:y=275:w=70:h=18:color=black@1:t=fill,drawbox=x=190:y=180:w=20:h=60:color=0x707070@1:t=fill';

beforeAll(() => {
  if (!hasFfmpeg) return;
  dir = mkdtempSync(path.join(os.tmpdir(), 'clipforge-layout-'));
  const run = (args: string[]) => {
    const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
    if (r.status !== 0) throw new Error(r.stderr.toString());
  };
  run(['-f', 'lavfi', '-i', 'color=c=0x2d2d2d:s=640x520', '-vf', FACE, '-frames:v', '1', path.join(dir, 'cam-face.png')]);
  run([
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25:duration=8',
    '-loop', '1', '-i', path.join(dir, 'cam-face.png'),
    '-filter_complex',
    '[1:v]format=gray,scale=320:260,format=yuv420p,noise=alls=8:allf=t[cam];[0:v][cam]overlay=x=W-w-24:y=H-h-24:shortest=1',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-t', '8', path.join(dir, 'stream.mp4'),
  ]);
}, 120_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

function spec(patch: Partial<RenderSpec> = {}): RenderSpec {
  return {
    clipId: 'c', sourceKey: 'k', start: 1, end: 6, aspectRatio: '9:16', reframe: null,
    captions: [], captionStyle: getPresetConfig('bold'), overlays: [], watermark: null, zoom: 1,
    autoZoom: null, audio: { normalize: false, fadeInSec: 0, fadeOutSec: 0 },
    layout: SPLIT, sourceWidth: 1280, sourceHeight: 720,
    ...patch,
  };
}

/** One gray frame of a file, at its own size. */
function grayFrame(file: string, width: number, height: number, t = 1): Uint8Array {
  const r = spawnSync(FFMPEG, ['-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1',
    '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 });
  // A 1080x1920 gray frame is 2 MB; spawnSync's default buffer is 1 MB and
  // truncates silently — which once let a check on the top panel pass while a
  // check on the bottom panel read nothing at all.
  if (r.stdout.length < width * height) throw new Error(`short frame: ${r.stdout.length} bytes`);
  return new Uint8Array(r.stdout).subarray(0, width * height);
}

function band(frame: Uint8Array, width: number, y0: number, y1: number): Uint8Array {
  return frame.slice(y0 * width, y1 * width);
}

/**
 * What the cam panel should hold: the cam region cut straight from the source
 * and cover-scaled to the panel. Compared pixel by pixel, which says "this
 * panel shows the webcam" without depending on a face detector's luck with a
 * drawn face.
 */
function expectedCamPanel(file: string, sourceT: number, width: number, height: number): Uint8Array {
  const r = spawnSync(FFMPEG, ['-loglevel', 'error', '-ss', String(sourceT), '-i', file, '-frames:v', '1',
    '-vf', `crop=${CAM.w}:${CAM.h}:${CAM.x}:${CAM.y},scale=${width}:${height}:force_original_aspect_ratio=increase:flags=bicubic,crop=${width}:${height}`,
    '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 });
  if (r.stdout.length < width * height) throw new Error(`short frame: ${r.stdout.length} bytes`);
  return new Uint8Array(r.stdout);
}

function meanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  if (!a.length || a.length !== b.length) throw new Error(`size mismatch: ${a.length} vs ${b.length}`);
  let sum = 0;
  const n = a.length;
  for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
  return sum / n;
}

describe.runIf(hasFfmpeg)('rendering a split clip', () => {
  it('stacks the webcam above the game, at the canvas size and the clip length', async () => {
    const out = path.join(dir, 'split.mp4');
    await renderClip({ inputPath: path.join(dir, 'stream.mp4'), outputPath: out, preset: 'ultrafast', spec: spec() });

    const probe = await probeMedia(out);
    expect(probe.width).toBe(1080);
    expect(probe.height).toBe(1920);
    expect(Math.abs(probe.durationSec - 5)).toBeLessThan(0.2);

    // The top panel is the webcam; the bottom one is not.
    const { camHeight, gameHeight } = splitPanels(SPLIT as Extract<ClipLayout, { kind: 'split' }>, '9:16');
    const frame = grayFrame(out, 1080, 1920);
    // Output t=1 is source t=2: the clip starts at 1s.
    const cam = expectedCamPanel(path.join(dir, 'stream.mp4'), 2, 1080, camHeight);
    expect(meanAbsDiff(band(frame, 1080, 0, camHeight), cam)).toBeLessThan(10);
    expect(meanAbsDiff(band(frame, 1080, camHeight, camHeight + camHeight), cam)).toBeGreaterThan(30);
    expect(gameHeight).toBe(1920 - camHeight);
  }, 120_000);

  it('puts the cam at the bottom when asked', async () => {
    const out = path.join(dir, 'split-bottom.mp4');
    await renderClip({
      inputPath: path.join(dir, 'stream.mp4'), outputPath: out, preset: 'ultrafast',
      spec: spec({ layout: { ...SPLIT, camPosition: 'bottom' } as ClipLayout }),
    });
    const { camHeight, gameHeight } = splitPanels(SPLIT as Extract<ClipLayout, { kind: 'split' }>, '9:16');
    const frame = grayFrame(out, 1080, 1920);
    const cam = expectedCamPanel(path.join(dir, 'stream.mp4'), 2, 1080, camHeight);
    expect(meanAbsDiff(band(frame, 1080, gameHeight, 1920), cam)).toBeLessThan(10);
  }, 120_000);

  it('draws the thumbnail in the same layout', async () => {
    const out = path.join(dir, 'poster.png');
    await renderPoster({ inputPath: path.join(dir, 'stream.mp4'), outputPath: out, spec: spec(), timeSec: 1 });
    const probe = await probeMedia(out);
    expect(probe.width).toBe(540);
    expect(probe.height).toBe(960);

    const r = spawnSync(FFMPEG, ['-loglevel', 'error', '-i', out, '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 });
    const frame = new Uint8Array(r.stdout);
    const camH = Math.round(splitPanels(SPLIT as Extract<ClipLayout, { kind: 'split' }>, '9:16').camHeight / 2);
    // Poster time 1s into a clip starting at 1s: source t=2.
    expect(meanAbsDiff(band(frame, 540, 0, camH), expectedCamPanel(path.join(dir, 'stream.mp4'), 2, 540, camH))).toBeLessThan(10);
  }, 60_000);

  it('renders full frame for a square clip even with a split stored', async () => {
    const out = path.join(dir, 'square.mp4');
    await renderClip({
      inputPath: path.join(dir, 'stream.mp4'), outputPath: out, preset: 'ultrafast',
      spec: spec({ aspectRatio: '1:1' }),
    });
    const probe = await probeMedia(out);
    expect(probe.width).toBe(1080);
    expect(probe.height).toBe(1080);
  }, 120_000);
});
