/**
 * Face detection, and the tracking built on it.
 *
 * The fixtures are drawn by ffmpeg at test time rather than committed: a face
 * is a contrast pattern — bright oval, dark eyes a third of the way down, dark
 * mouth two thirds — and the cascade fires on a rendered one. That keeps the
 * repository free of a binary fixture and of someone's photograph, and makes
 * the negatives (bars, noise, test patterns) just as easy to produce.
 *
 * A drawn face is a weaker subject than a photograph, so these tests are a
 * regression guard rather than a claim about accuracy in the wild.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { detectFaces, detectProfilesAsync } from '@/video/faces';
import { FaceSubjectDetector } from '@/video/face-detector';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
let dir: string;

function ffmpeg(args: string[]) {
  const res = spawnSync(FFMPEG, ['-v', 'error', '-y', ...args], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`ffmpeg failed: ${res.stderr}`);
}

/** A face-shaped contrast pattern, which is what the cascade actually keys on. */
const FACE_FILTER =
  "geq=lum='if(lt(((X-200)/110)*((X-200)/110)+((Y-205)/140)*((Y-205)/140),1),200,45)'," +
  'drawbox=x=140:y=150:w=45:h=22:color=black@1:t=fill,' +
  'drawbox=x=215:y=150:w=45:h=22:color=black@1:t=fill,' +
  'drawbox=x=165:y=275:w=70:h=18:color=black@1:t=fill,' +
  'drawbox=x=190:y=180:w=20:h=60:color=0x707070@1:t=fill';

function grayFrame(name: string): { gray: Uint8Array; width: number; height: number } {
  return { gray: new Uint8Array(readFileSync(path.join(dir, name))), width: 400, height: 400 };
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-faces-'));

  ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x333333:s=400x400', '-vf', FACE_FILTER,
    '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', path.join(dir, 'face.gray')]);

  for (const [name, source] of [
    ['bars', 'smptebars=size=400x400:rate=1'],
    ['pattern', 'testsrc2=size=400x400:rate=1'],
  ] as const) {
    ffmpeg(['-f', 'lavfi', '-i', source, '-frames:v', '1', '-pix_fmt', 'gray',
      '-f', 'rawvideo', path.join(dir, `${name}.gray`)]);
  }
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=400x400:rate=1', '-vf', 'noise=alls=90:allf=t+u',
    '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', path.join(dir, 'noise.gray')]);

  // A face that crosses the frame, for the tracking tests.
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x333333:s=400x400', '-vf', FACE_FILTER,
    '-frames:v', '1', path.join(dir, 'face.png')]);
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25:duration=8',
    '-i', path.join(dir, 'face.png'),
    '-filter_complex', "[1:v]scale=260:260[f];[0:v][f]overlay=x='120+(W-w-240)*t/8':y=230",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-t', '8', path.join(dir, 'moving-face.mp4')]);

  // Same video with no face in it at all, for the fallback test.
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25:duration=4',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-t', '4', path.join(dir, 'no-face.mp4')]);
}, 180_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('detectFaces', () => {
  it('finds the face, where the face is', () => {
    const { gray, width, height } = grayFrame('face.gray');
    const faces = detectFaces(gray, width, height);

    expect(faces).toHaveLength(1);
    const [face] = faces;
    const cx = (face.x + face.w / 2) / width;
    const cy = (face.y + face.h / 2) / height;
    // The drawn head is centred near (0.5, 0.51) and about half the frame wide.
    expect(cx).toBeGreaterThan(0.35);
    expect(cx).toBeLessThan(0.65);
    expect(cy).toBeGreaterThan(0.35);
    expect(cy).toBeLessThan(0.7);
    expect(face.w / width).toBeGreaterThan(0.2);
  });

  it('reports nothing on frames with no face in them', () => {
    for (const name of ['bars', 'pattern', 'noise'] as const) {
      const { gray, width, height } = grayFrame(`${name}.gray`);
      expect(detectFaces(gray, width, height), `${name} should have no faces`).toHaveLength(0);
    }
  });

  it('sees no turned head in frames without one', async () => {
    for (const name of ['bars', 'pattern', 'noise'] as const) {
      const { gray, width, height } = grayFrame(`${name}.gray`);
      const found = await detectProfilesAsync(gray, width, height, { minSizeRatio: 0.25, minNeighbours: 3 });
      expect(found, `${name} should have no profiles`).toHaveLength(0);
    }
  });

  it('needs several overlapping hits before it believes a face', () => {
    const { gray, width, height } = grayFrame('noise.gray');
    // With the neighbour requirement removed, noise produces stray windows;
    // that requirement is the whole false-positive defence.
    const strict = detectFaces(gray, width, height, { minNeighbours: 3 });
    const loose = detectFaces(gray, width, height, { minNeighbours: 1 });
    expect(strict.length).toBeLessThanOrEqual(loose.length);
    expect(strict).toHaveLength(0);
  });

  it('declines frames smaller than the detection window', () => {
    expect(detectFaces(new Uint8Array(10 * 10), 10, 10)).toEqual([]);
  });
});

describe('tracking a face through a clip', () => {
  it('follows a head across the frame', async () => {
    const detections = await new FaceSubjectDetector().detect({
      filePath: path.join(dir, 'moving-face.mp4'),
      start: 0,
      duration: 8,
      fps: 2,
    });

    expect(detections.length).toBeGreaterThan(4);

    // The head travels left to right, so the detections must too.
    const ordered = [...detections].sort((a, b) => a.t - b.t);
    const first = ordered[0];
    const last = ordered[ordered.length - 1];
    expect(last.x).toBeGreaterThan(first.x + 0.25);

    // And each one must land on the head, not merely somewhere to its right:
    // the box is reported by its top-left corner, so its centre is the head's.
    for (const d of ordered) {
      const expected = (120 + (1280 - 260 - 240) * (d.t / 8) + 130) / 1280;
      expect(Math.abs(d.x + d.w / 2 - expected)).toBeLessThan(0.12);
    }
  }, 180_000);

  it('hands a clip with no faces to the saliency detector rather than giving up', async () => {
    const detections = await new FaceSubjectDetector().detect({
      filePath: path.join(dir, 'no-face.mp4'),
      start: 0,
      duration: 4,
      fps: 2,
    });

    // Saliency always has an opinion, so an empty result would mean the
    // reframer falls back to a static centre crop for the whole clip.
    expect(detections.length).toBeGreaterThan(0);
  }, 180_000);
});
