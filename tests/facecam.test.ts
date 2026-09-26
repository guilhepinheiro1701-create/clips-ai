/**
 * Facecam detection.
 *
 * The cam in the fixtures is *live*: sensor noise and a little drift, the way
 * a webcam image is. That matters. A static drawn face inside a static pad
 * gives the detector straight edges inside the cam that no real camera would
 * produce, and a detector tuned on that would be tuned for the wrong thing.
 *
 * The game side is ffmpeg's testsrc2, which happens to hold a static
 * checkerboard right next to the cam — a fair stand-in for a HUD panel, and
 * the trap that snapped an earlier version of the border search 120px wide.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rm } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { detectFacecam, findFacecam, insideRegion, type Rect } from '@/video/facecam';
import type { FaceBox } from '@/video/faces';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hasFfmpeg = spawnSync(FFMPEG, ['-version']).status === 0;

const FACE =
  "format=gray,geq=lum='if(lt(((X-200)/110)*((X-200)/110)+((Y-205)/140)*((Y-205)/140),1),200,45)'," +
  'drawbox=x=140:y=150:w=45:h=22:color=black@1:t=fill,' +
  'drawbox=x=215:y=150:w=45:h=22:color=black@1:t=fill,' +
  'drawbox=x=165:y=275:w=70:h=18:color=black@1:t=fill,' +
  'drawbox=x=190:y=180:w=20:h=60:color=0x707070@1:t=fill';

let dir: string;
const ffmpeg = (args: string[]) => {
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
  if (r.status !== 0) throw new Error(r.stderr.toString());
};

/** The truth for the cam fixture, in source pixels. */
const CAM: Rect = { x: 936, y: 436, w: 320, h: 260 };

function iou(a: Rect, b: Rect): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = ix * iy;
  return inter / (a.w * a.h + b.w * b.h - inter);
}

beforeAll(() => {
  if (!hasFfmpeg) return;
  dir = mkdtempSync(path.join(os.tmpdir(), 'clipforge-facecam-'));

  ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x2d2d2d:s=640x520', '-vf', FACE, '-frames:v', '1', path.join(dir, 'cam-face.png')]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x333333:s=400x400', '-vf', FACE, '-frames:v', '1', path.join(dir, 'face.png')]);

  // A stream: game full frame, live webcam bottom-right.
  ffmpeg([
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25:duration=10',
    '-loop', '1', '-i', path.join(dir, 'cam-face.png'),
    '-filter_complex',
    '[1:v]format=gray,scale=320:260,format=yuv420p,pad=iw+40:ih+40:20:20:color=0x2d2d2d,' +
      "crop=320:260:x='20+6*sin(t*1.3)':y='20+4*sin(t*0.9)',noise=alls=10:allf=t[cam];" +
      '[0:v][cam]overlay=x=W-w-24:y=H-h-24:shortest=1',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-t', '10', path.join(dir, 'stream.mp4'),
  ]);

  // A talking head: one big face in the middle.
  ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=0x333333:s=1280x720:rate=25:duration=6',
    '-loop', '1', '-i', path.join(dir, 'face.png'),
    '-filter_complex', '[1:v]scale=440:440[f];[0:v][f]overlay=x=420:y=140:shortest=1,noise=alls=8:allf=t',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-t', '6', path.join(dir, 'talking-head.mp4'),
  ]);

  // A small face that travels the frame, like a character in the game.
  ffmpeg([
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25:duration=10',
    '-loop', '1', '-i', path.join(dir, 'face.png'),
    '-filter_complex', "[1:v]scale=200:200[f];[0:v][f]overlay=x='40+(W-w-80)*t/10':y='60+(H-h-120)*t/10':shortest=1",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-t', '10', path.join(dir, 'wandering.mp4'),
  ]);

  ffmpeg([
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25:duration=6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(dir, 'no-face.mp4'),
  ]);
}, 180_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

const detect = (name: string, durationSec: number) =>
  detectFacecam({ filePath: path.join(dir, name), durationSec, sourceWidth: 1280, sourceHeight: 720 });

describe.runIf(hasFfmpeg)('detectFacecam', () => {
  it('finds the webcam overlay and its exact rectangle', async () => {
    const found = await detect('stream.mp4', 10);
    expect(found).not.toBeNull();
    expect(found!.bordered).toBe(true);
    expect(iou(found!, CAM)).toBeGreaterThan(0.9);
  }, 60_000);

  it('does not mistake a talking head for a facecam', async () => {
    expect(await detect('talking-head.mp4', 6)).toBeNull();
  }, 60_000);

  it('does not mistake a face moving through the game for a facecam', async () => {
    expect(await detect('wandering.mp4', 10)).toBeNull();
  }, 60_000);

  it('finds nothing where there is no face', async () => {
    expect(await detect('no-face.mp4', 6)).toBeNull();
  }, 60_000);
});

describe('findFacecam', () => {
  const W = 640;
  const H = 360;
  const blank = () => new Uint8Array(W * H).fill(40);
  const box = (x: number, y: number, s: number): FaceBox => ({ x, y, w: s, h: s, neighbours: 4 });

  it('rejects a wide shot of two people', () => {
    // Two small, steady faces either side of centre: a podcast, not a stream.
    const frames = Array.from({ length: 12 }, blank);
    const faces = frames.map(() => [box(170, 130, 60), box(410, 130, 60)]);
    expect(findFacecam(frames, faces, W, H)).toBeNull();
  });

  it('needs the face in most frames', () => {
    const frames = Array.from({ length: 12 }, blank);
    const faces = frames.map((_, i) => (i < 5 ? [box(520, 250, 50)] : []));
    expect(findFacecam(frames, faces, W, H)).toBeNull();
  });

  it('falls back to an estimate that contains the face when there is no border to find', () => {
    // Uniform frames: nothing to snap to, so the rectangle is estimated.
    const frames = Array.from({ length: 12 }, blank);
    const faces = frames.map(() => [box(540, 250, 50)]);
    const found = findFacecam(frames, faces, W, H)!;

    expect(found.bordered).toBe(false);
    expect(found.x).toBeLessThanOrEqual(540);
    expect(found.y).toBeLessThanOrEqual(250);
    expect(found.x + found.w).toBeGreaterThanOrEqual(590);
    expect(found.y + found.h).toBeGreaterThanOrEqual(300);
  });
});

describe('insideRegion', () => {
  it('tests normalised points against a region in source pixels', () => {
    expect(insideRegion(0.85, 0.78, CAM, 1280, 720)).toBe(true);
    expect(insideRegion(0.5, 0.5, CAM, 1280, 720)).toBe(false);
  });
});
