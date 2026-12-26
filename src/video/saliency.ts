/**
 * Subject detection.
 *
 * A real face detector (MediaPipe, a YOLO-face ONNX model, a cloud vision API)
 * is a drop-in replacement here: implement `SubjectDetector` and register it.
 * What ships is a saliency detector that needs no model weights and no network,
 * built on two observations about talking-head video:
 *
 *   - faces carry far more high-frequency detail than backgrounds, and
 *   - the speaker is the part of the frame that *moves* between samples.
 *
 * We pull small grayscale frames straight out of ffmpeg as raw bytes (no image
 * decoding library needed), build a combined detail+motion energy map, and
 * report the dominant blob per frame as a normalised box.
 */
import { env } from '@/lib/env';
import type { DetectedFace } from '@/types';
import { clamp, round } from '@/lib/utils';
import { runCommandBinary } from './process';
import { yieldToEventLoop } from './faces';

export interface SubjectDetector {
  readonly id: string;
  readonly label: string;
  detect(input: DetectSubjectsInput): Promise<DetectedFace[]>;
}

export interface DetectSubjectsInput {
  filePath: string;
  start: number;
  duration: number;
  /** Samples per second. 2 is plenty: the smoother interpolates the rest. */
  fps?: number;
  signal?: AbortSignal;
}

const GRID_W = 64;
const GRID_H = 36;

/** Decode raw gray8 frames from ffmpeg into per-frame Uint8Array planes. */
export async function sampleGrayFrames(
  input: DetectSubjectsInput,
  size?: { width: number; height: number },
): Promise<{ frames: Uint8Array[]; width: number; height: number; fps: number }> {
  const fps = input.fps ?? 2;
  // Saliency works on a 64x36 grid; face detection needs enough pixels for a
  // 24x24 window to land on a head, so it asks for a bigger one.
  const gridW = size?.width ?? GRID_W;
  const gridH = size?.height ?? GRID_H;

  // round=up: the sample at time t is the frame on screen at t. The filter's
  // default looks up to half a step ahead, so at 2 fps the last sample of a
  // shot already showed the next one and the crop slid towards it.
  const args = [
    '-hide_banner', '-nostdin', '-loglevel', 'error',
    '-ss', String(Math.max(0, input.start)),
    '-i', input.filePath,
    '-t', String(Math.max(0.1, input.duration)),
    '-vf', `fps=${fps}:round=up,scale=${gridW}:${gridH}:flags=area`,
    '-pix_fmt', 'gray',
    '-f', 'rawvideo',
    '-',
  ];

  const { stdout } = await runCommandBinary(env.FFMPEG_PATH, args, {
    signal: input.signal,
    timeoutMs: 20 * 60 * 1000,
    // A 60s clip at 2fps is 120 frames × 2304 bytes — tiny. Cap generously.
    maxStdoutBytes: 64 * 1024 * 1024,
  });

  const frameSize = gridW * gridH;
  const count = Math.floor(stdout.length / frameSize);
  const frames: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    frames.push(new Uint8Array(stdout.subarray(i * frameSize, (i + 1) * frameSize)));
  }

  return { frames, width: gridW, height: gridH, fps };
}

/** Sobel-style gradient magnitude — high where there is facial detail. */
export function detailMap(frame: Uint8Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -frame[i - w - 1] - 2 * frame[i - 1] - frame[i + w - 1] +
        frame[i - w + 1] + 2 * frame[i + 1] + frame[i + w + 1];
      const gy =
        -frame[i - w - 1] - 2 * frame[i - w] - frame[i - w + 1] +
        frame[i + w - 1] + 2 * frame[i + w] + frame[i + w + 1];
      out[i] = Math.sqrt(gx * gx + gy * gy);
    }
  }
  return out;
}

/** Absolute temporal difference — high where the subject is moving. */
export function motionMap(frame: Uint8Array, previous: Uint8Array | null, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  if (!previous) return out;
  for (let i = 0; i < w * h; i++) {
    out[i] = Math.abs(frame[i] - previous[i]);
  }
  return out;
}

/** Separable box blur — cheap smoothing so single pixels can't win. */
export function blur(map: Float32Array, w: number, h: number, radius = 2): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let n = 0;
      for (let dx = -radius; dx <= radius; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= w) continue;
        sum += map[y * w + xx];
        n++;
      }
      tmp[y * w + x] = sum / Math.max(1, n);
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let n = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        sum += tmp[yy * w + x];
        n++;
      }
      out[y * w + x] = sum / Math.max(1, n);
    }
  }

  return out;
}

/**
 * Reduce an energy map to at most `maxBlobs` regions.
 * We take the peak, carve out the region around it that is still above a
 * fraction of the peak, then repeat on what is left.
 */
export function findBlobs(
  energy: Float32Array,
  w: number,
  h: number,
  maxBlobs = 2,
): Array<{ x: number; y: number; w: number; h: number; strength: number }> {
  const work = Float32Array.from(energy);
  let globalMax = 0;
  for (let i = 0; i < work.length; i++) if (work[i] > globalMax) globalMax = work[i];
  if (globalMax <= 0) return [];

  const blobs: Array<{ x: number; y: number; w: number; h: number; strength: number }> = [];

  for (let b = 0; b < maxBlobs; b++) {
    let peak = 0;
    let peakIdx = -1;
    for (let i = 0; i < work.length; i++) {
      if (work[i] > peak) {
        peak = work[i];
        peakIdx = i;
      }
    }
    if (peakIdx === -1 || peak < globalMax * 0.42) break;

    const threshold = peak * 0.45;
    const px = peakIdx % w;
    const py = Math.floor(peakIdx / w);

    // Flood fill from the peak over everything above the threshold.
    const stack = [peakIdx];
    const seen = new Set<number>([peakIdx]);
    let minX = px;
    let maxX = px;
    let minY = py;
    let maxY = py;
    let sum = 0;
    let sumX = 0;
    let sumY = 0;

    while (stack.length) {
      const idx = stack.pop()!;
      const x = idx % w;
      const y = Math.floor(idx / w);
      const v = work[idx];
      if (v < threshold) continue;

      sum += v;
      sumX += x * v;
      sumY += y * v;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      work[idx] = 0;

      const neighbours = [
        x > 0 ? idx - 1 : -1,
        x < w - 1 ? idx + 1 : -1,
        y > 0 ? idx - w : -1,
        y < h - 1 ? idx + w : -1,
      ];
      for (const n of neighbours) {
        if (n >= 0 && !seen.has(n) && work[n] >= threshold) {
          seen.add(n);
          stack.push(n);
        }
      }
    }

    if (sum <= 0) break;

    // Use the intensity-weighted centroid, not the bounding-box centre — it is
    // far more stable frame to frame.
    const cx = sumX / sum;
    const cy = sumY / sum;
    const bw = Math.max(2, maxX - minX + 1);
    const bh = Math.max(2, maxY - minY + 1);

    blobs.push({
      x: clamp((cx - bw / 2) / w, 0, 1),
      y: clamp((cy - bh / 2) / h, 0, 1),
      w: clamp(bw / w, 0.02, 1),
      h: clamp(bh / h, 0.02, 1),
      strength: peak / globalMax,
    });
  }

  return blobs;
}

/**
 * The shipped detector: detail + motion saliency, no model required.
 */
export class SaliencySubjectDetector implements SubjectDetector {
  readonly id = 'saliency';
  readonly label = 'Detail + motion saliency';

  async detect(input: DetectSubjectsInput): Promise<DetectedFace[]> {
    const { frames, width, height, fps } = await sampleGrayFrames(input);
    if (!frames.length) return [];

    const out: DetectedFace[] = [];
    let previous: Uint8Array | null = null;

    for (let i = 0; i < frames.length; i++) {
      // Let the web server breathe between frames (see detectFacesAsync).
      if (i % 4 === 3) await yieldToEventLoop();
      const frame = frames[i];
      const detail = detailMap(frame, width, height);
      const motion = motionMap(frame, previous, width, height);

      // Normalise each map before combining so one cannot swamp the other.
      let detailMax = 1;
      let motionMax = 1;
      for (let j = 0; j < detail.length; j++) {
        if (detail[j] > detailMax) detailMax = detail[j];
        if (motion[j] > motionMax) motionMax = motion[j];
      }

      const energy = new Float32Array(detail.length);
      for (let j = 0; j < detail.length; j++) {
        const d = detail[j] / detailMax;
        const m = motion[j] / motionMax;
        // Motion is the stronger speaker signal; detail keeps it anchored on
        // the face rather than on a waving hand.
        energy[j] = d * 0.45 + m * 0.55;
      }

      // Faces are usually in the upper-middle of the frame; a gentle prior
      // there beats letting a bright floor or logo win.
      for (let y = 0; y < height; y++) {
        const vertical = 1 - Math.abs(y / height - 0.38) * 0.9;
        for (let x = 0; x < width; x++) {
          energy[y * width + x] *= Math.max(0.35, vertical);
        }
      }

      const smoothed = blur(energy, width, height, 2);
      const blobs = findBlobs(smoothed, width, height, 2);
      const t = round(input.start + i / fps, 3);

      if (!blobs.length) {
        previous = frame;
        continue;
      }

      // The strongest blob is treated as the speaker when there is motion.
      const hasMotion = motionMax > 6;
      blobs.forEach((blob, idx) => {
        out.push({
          t,
          x: round(blob.x, 4),
          y: round(blob.y, 4),
          w: round(blob.w, 4),
          h: round(blob.h, 4),
          confidence: round(clamp(blob.strength, 0.1, 1), 3),
          speaking: idx === 0 && hasMotion,
        });
      });

      previous = frame;
    }

    return out;
  }
}

