/**
 * Frontal face detection, Viola-Jones, no dependencies.
 *
 * The reframer needs to know where the person is. Saliency (detail + motion)
 * approximates that and is what shipped, but it follows whatever moves most —
 * a hand, a chart, a passing car — which is exactly wrong for a talking head.
 * This finds actual faces.
 *
 * It runs on the gray8 frames the pipeline already pipes out of ffmpeg, so
 * there is no image decoding, no model server, and nothing to install. The
 * cascade is OpenCV's `haarcascade_frontalface_default`, converted to JSON by
 * scripts/vendor/convert-cascade.mjs.
 *
 * ---------------------------------------------------------------------------
 * The cascade data in src/video/cascades/frontal-face.json is:
 *
 *   Stump-based 24x24 discrete adaboost frontal face detector.
 *   Created by Rainer Lienhart.
 *   Copyright (C) 2000, Intel Corporation, all rights reserved.
 *
 * Redistributed under the Intel Open Source Computer Vision Library license
 * (BSD-style): redistributions of source code must retain the above copyright
 * notice, this list of conditions and the following disclaimer. The software
 * is provided "as is", without warranty of any kind.
 *
 * src/video/cascades/profile-face.json is OpenCV's `haarcascade_profileface`,
 * a 20x20 profile face detector contributed by David Bradley from Princeton
 * University, under the same license.
 * ---------------------------------------------------------------------------
 */
import cascadeData from './cascades/frontal-face.json';
import profileData from './cascades/profile-face.json';

interface WeakClassifier {
  /** [x, y, w, h, weight] in the 24x24 reference window. */
  rects: number[][];
  threshold: number;
  left: number;
  right: number;
}

interface Cascade {
  width: number;
  height: number;
  stages: Array<{ threshold: number; weak: WeakClassifier[] }>;
}

const CASCADE = cascadeData as Cascade;
const PROFILE = profileData as Cascade;

export interface FaceBox {
  /** Pixel coordinates in the frame that was searched. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** How many overlapping detections backed this box. More is stronger. */
  neighbours: number;
}

export interface DetectFacesOptions {
  /** Smallest face to look for, as a fraction of frame height. */
  minSizeRatio?: number;
  /** Largest face to look for, as a fraction of frame height. */
  maxSizeRatio?: number;
  /**
   * Window growth per scale step.
   *
   * Measured, not guessed: at 1.2 a face fires in too few windows to clear the
   * neighbour requirement and is dropped entirely — a head that is plainly
   * there is missed at some sizes and found at others. 1.15 detects at every
   * size tried, and is faster than 1.1 for the same result.
   */
  scaleStep?: number;
  /**
   * How many overlapping hits a box needs to survive.
   *
   * This is the false-positive control: a real face fires at several nearby
   * positions and scales, a texture that happens to fool one window does not.
   */
  minNeighbours?: number;
}

/**
 * Integral images: running sums so any rectangle's total is four lookups.
 *
 * Both the plain and the squared sum are needed — the squared one gives the
 * window's variance, which every feature threshold is scaled by, so that a
 * face in shadow and a face in sunlight compare the same way.
 */
function integralImages(gray: Uint8Array, width: number, height: number) {
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  const sqSum = new Float64Array(stride * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    let rowSqSum = 0;
    for (let x = 0; x < width; x++) {
      const value = gray[y * width + x];
      rowSum += value;
      rowSqSum += value * value;
      const here = (y + 1) * stride + (x + 1);
      const above = y * stride + (x + 1);
      sum[here] = sum[above] + rowSum;
      sqSum[here] = sqSum[above] + rowSqSum;
    }
  }
  return { sum, sqSum, stride };
}

const rectSum = (sum: Float64Array, stride: number, x: number, y: number, w: number, h: number) =>
  sum[y * stride + x] +
  sum[(y + h) * stride + (x + w)] -
  sum[y * stride + (x + w)] -
  sum[(y + h) * stride + x];

export function detectFaces(
  gray: Uint8Array,
  width: number,
  height: number,
  options: DetectFacesOptions = {},
): FaceBox[] {
  const scan = scanFaces(gray, width, height, options);
  let step = scan.next();
  while (!step.done) step = scan.next();
  return step.value;
}

/**
 * The same detection, in slices of `sliceMs` with the event loop let through
 * between them. The worker runs inside the web server process by default, so
 * a facecam search scanning ten frames at ~0.6 s each used to freeze every
 * page and button for six seconds — and drop connections that were waiting.
 */
export async function detectFacesAsync(
  gray: Uint8Array,
  width: number,
  height: number,
  options: DetectFacesOptions = {},
  sliceMs = 25,
): Promise<FaceBox[]> {
  return runSliced(scanFaces(gray, width, height, options), sliceMs);
}

/**
 * Faces turned to one side, which the frontal cascade does not see: at a
 * podcast table the person talking looks at whoever sits next to them. The
 * cascade only knows faces looking one way, so the mirrored frame is searched
 * too. Twice the work of a frontal pass: ask only when that one came up empty.
 */
export async function detectProfilesAsync(
  gray: Uint8Array,
  width: number,
  height: number,
  options: DetectFacesOptions = {},
  sliceMs = 25,
): Promise<FaceBox[]> {
  const found = await runSliced(scanFaces(gray, width, height, options, PROFILE), sliceMs);
  const mirrored = await runSliced(scanFaces(mirror(gray, width, height), width, height, options, PROFILE), sliceMs);
  for (const box of mirrored) {
    const back = { ...box, x: width - box.x - box.w };
    const same = found.find((f) => overlaps(f, back));
    if (!same) found.push(back);
    else if (back.neighbours > same.neighbours) Object.assign(same, back);
  }
  return found.sort((a, b) => b.neighbours - a.neighbours);
}

function mirror(gray: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(gray.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) out[row + x] = gray[row + width - 1 - x]!;
  }
  return out;
}

async function runSliced(scan: Generator<void, FaceBox[]>, sliceMs: number): Promise<FaceBox[]> {
  let sliceStart = performance.now();
  let step = scan.next();
  while (!step.done) {
    if (performance.now() - sliceStart > sliceMs) {
      await yieldToEventLoop();
      sliceStart = performance.now();
    }
    step = scan.next();
  }
  return step.value;
}

/** Let pending I/O (HTTP requests, timers) run before carrying on. */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** The scan, pausing (yield) after every row of windows. */
function* scanFaces(
  gray: Uint8Array,
  width: number,
  height: number,
  options: DetectFacesOptions,
  cascade: Cascade = CASCADE,
): Generator<void, FaceBox[]> {
  const {
    minSizeRatio = 0.12,
    maxSizeRatio = 0.9,
    scaleStep = 1.15,
    minNeighbours = 3,
  } = options;

  if (width < cascade.width || height < cascade.height) return [];

  const { sum, sqSum, stride } = integralImages(gray, width, height);
  const hits: FaceBox[] = [];

  const minWindow = Math.max(cascade.width, Math.round(height * minSizeRatio));
  const maxWindow = Math.min(Math.min(width, height), Math.round(height * maxSizeRatio));

  for (let window = minWindow; window <= maxWindow; window = Math.round(window * scaleStep)) {
    const scale = window / cascade.width;
    const inverseArea = 1 / (window * window);
    // Step with the window: scanning every pixel at every scale is what makes
    // a naive implementation unusably slow, and costs almost no recall.
    const step = Math.max(1, Math.round(window * 0.1));

    for (let y = 0; y + window < height; y += step) {
      for (let x = 0; x + window < width; x += step) {
        const total = rectSum(sum, stride, x, y, window, window);
        const totalSq = rectSum(sqSum, stride, x, y, window, window);
        const mean = total * inverseArea;
        const variance = totalSq * inverseArea - mean * mean;
        // A flat patch has no variance to normalise by; treat it as 1 so the
        // thresholds stay meaningful instead of exploding.
        const deviation = variance > 1 ? Math.sqrt(variance) : 1;

        if (passesCascade(cascade, sum, stride, x, y, scale, inverseArea, deviation)) {
          hits.push({ x, y, w: window, h: window, neighbours: 1 });
        }
      }
      yield;
    }
  }

  return groupOverlapping(hits, minNeighbours);
}

function passesCascade(
  cascade: Cascade,
  sum: Float64Array,
  stride: number,
  originX: number,
  originY: number,
  scale: number,
  inverseArea: number,
  deviation: number,
): boolean {
  for (const stage of cascade.stages) {
    let stageSum = 0;

    for (const weak of stage.weak) {
      let value = 0;
      for (const [rx, ry, rw, rh, weight] of weak.rects) {
        const sx = originX + Math.round(rx * scale);
        const sy = originY + Math.round(ry * scale);
        const sw = Math.round(rw * scale);
        const sh = Math.round(rh * scale);
        if (sw <= 0 || sh <= 0) continue;
        value += rectSum(sum, stride, sx, sy, sw, sh) * weight;
      }
      stageSum += value * inverseArea < weak.threshold * deviation ? weak.left : weak.right;
    }

    // Every stage must pass. Rejecting early is the whole point of a cascade:
    // the vast majority of windows die in the first two.
    if (stageSum < stage.threshold) return false;
  }
  return true;
}

/**
 * Merge the cluster of hits a real face produces into one box.
 *
 * A face fires at several neighbouring positions and scales. Anything backed
 * by fewer than `minNeighbours` hits is discarded as noise.
 */
function groupOverlapping(hits: FaceBox[], minNeighbours: number): FaceBox[] {
  const groups: FaceBox[][] = [];

  for (const hit of hits) {
    const group = groups.find(([first]) => overlaps(first, hit));
    if (group) group.push(hit);
    else groups.push([hit]);
  }

  return groups
    .filter((group) => group.length >= minNeighbours)
    .map((group) => {
      const n = group.length;
      return {
        x: Math.round(group.reduce((s, b) => s + b.x, 0) / n),
        y: Math.round(group.reduce((s, b) => s + b.y, 0) / n),
        w: Math.round(group.reduce((s, b) => s + b.w, 0) / n),
        h: Math.round(group.reduce((s, b) => s + b.h, 0) / n),
        neighbours: n,
      };
    })
    .sort((a, b) => b.neighbours - a.neighbours);
}

function overlaps(a: FaceBox, b: FaceBox): boolean {
  const overlapX = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const overlapY = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const intersection = overlapX * overlapY;
  if (intersection === 0) return false;
  const union = a.w * a.h + b.w * b.h - intersection;
  return intersection / union > 0.3;
}
