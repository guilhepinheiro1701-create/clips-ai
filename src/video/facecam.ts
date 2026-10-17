/**
 * Facecam detection.
 *
 * A stream recording has two subjects in one frame: the game, and a small
 * webcam overlay of the player in a corner. The face tracker cannot tell them
 * apart — it finds a face and frames it — so a vertical crop of a stream came
 * out as the webcam corner plus a sliver of game. Measured on a 1280×720
 * fixture with the cam bottom-right, the 9:16 crop sat at x=876–1280: the
 * right edge, which is where the cam is.
 *
 * What makes a facecam recognisable is not the face, it is how the face
 * *behaves*: small, in the same place in nearly every frame across the whole
 * video, and pushed out to an edge. A talking head is big and central; faces in
 * the game itself come and go. The overlay's rectangle is then found from its
 * border, which is the one straight edge that stays put while everything around
 * it — the game outside, the player inside — keeps moving.
 */
import { env } from '@/lib/env';
import { clamp, round } from '@/lib/utils';
import { detectFacesAsync, type FaceBox } from './faces';
import { runCommandBinary } from './process';

/** The grid faces are searched on. Matches the face detector's. */
const GRID = { width: 640, height: 360 };

/** Frames sampled across the whole video. Enough to see persistence. */
const SAMPLES = 16;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FacecamRegion extends Rect {
  /** 0-1: the share of sampled frames the cam face was found in. */
  presence: number;
  /** Whether the rectangle was found from the overlay's border (true) or estimated from the face (false). */
  bordered: boolean;
}

export interface FindFacecamOptions {
  /** Share of sampled frames the face must appear in, at the same spot. */
  minPresence?: number;
  /** Largest face, as a share of frame width, that can still be a facecam face. */
  maxFaceWidth?: number;
}

const DEFAULTS = { minPresence: 0.6, maxFaceWidth: 0.16 } satisfies Required<FindFacecamOptions>;

/** How far two face centres may drift, as a share of frame width, and still be the same cam. */
const SAME_SPOT = 0.035;

/**
 * Find the facecam in frames already searched for faces.
 *
 * Pure: takes the frames and their detections, so it can be tested without
 * ffmpeg. Coordinates in and out are in the frames' own pixels.
 */
export function findFacecam(
  frames: Uint8Array[],
  perFrame: FaceBox[][],
  width: number,
  height: number,
  options: FindFacecamOptions = {},
): FacecamRegion | null {
  const opts = { ...DEFAULTS, ...options };
  if (!frames.length) return null;

  // Cluster face centres across frames. A facecam is one cluster holding a
  // face in most frames; everything else is noise or a face in the game.
  interface Cluster { cx: number; cy: number; boxes: FaceBox[]; frames: Set<number> }
  const clusters: Cluster[] = [];
  const tolerance = SAME_SPOT * width;

  perFrame.forEach((boxes, frameIndex) => {
    for (const box of boxes) {
      if (box.w / width > opts.maxFaceWidth) continue;
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      const near = clusters.find((c) => Math.hypot(c.cx - cx, c.cy - cy) <= tolerance);
      if (near) {
        near.boxes.push(box);
        near.frames.add(frameIndex);
        // Running mean keeps the cluster centred as evidence accumulates.
        near.cx += (cx - near.cx) / near.boxes.length;
        near.cy += (cy - near.cy) / near.boxes.length;
      } else {
        clusters.push({ cx, cy, boxes: [box], frames: new Set([frameIndex]) });
      }
    }
  });

  const best = clusters.sort((a, b) => b.frames.size - a.frames.size)[0];
  if (!best) return null;

  const presence = best.frames.size / frames.length;
  if (presence < opts.minPresence) return null;

  // Off-centre: a small, steady face in the middle of the frame is a wide shot
  // of someone talking, not an overlay.
  const nx = best.cx / width;
  const ny = best.cy / height;
  if (Math.abs(nx - 0.5) < 0.2 && Math.abs(ny - 0.5) < 0.2) return null;

  const face = medianBox(best.boxes);
  const estimate = estimateCamRect(face, width, height);

  // The estimate must reach toward an edge, or this is a person standing to one
  // side of a shot rather than an overlay stuck to the side of the screen.
  const margin = 0.12;
  const nearEdge =
    estimate.x / width < margin ||
    (estimate.x + estimate.w) / width > 1 - margin ||
    estimate.y / height < margin ||
    (estimate.y + estimate.h) / height > 1 - margin;
  if (!nearEdge) return null;

  const refined = refineByBorder(frames, width, height, face, estimate);
  const rect = refined ?? estimate;

  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    w: Math.round(rect.w),
    h: Math.round(rect.h),
    presence: round(presence, 3),
    bordered: refined !== null,
  };
}

function medianBox(boxes: FaceBox[]): Rect {
  const med = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  return {
    x: med(boxes.map((b) => b.x)),
    y: med(boxes.map((b) => b.y)),
    w: med(boxes.map((b) => b.w)),
    h: med(boxes.map((b) => b.h)),
  };
}

/**
 * The webcam frame around a face, estimated from typical framing: head and
 * shoulders, the face a little above centre, the cam a bit wider than tall.
 */
function estimateCamRect(face: Rect, width: number, height: number): Rect {
  const w = face.w * 2.6;
  const h = face.h * 2.3;
  const cx = face.x + face.w / 2;
  // The face sits about 42% of the way down a typical cam.
  const top = face.y + face.h / 2 - h * 0.42;
  return clampRect({ x: cx - w / 2, y: top, w, h }, width, height);
}

function clampRect(r: Rect, width: number, height: number): Rect {
  const x = clamp(r.x, 0, width - 1);
  const y = clamp(r.y, 0, height - 1);
  return { x, y, w: clamp(r.x + r.w, x + 1, width) - x, h: clamp(r.y + r.h, y + 1, height) - y };
}

/** A pixel step this large reads as an edge. Gray levels, 0-255. */
const EDGE_STEP = 14;
/** Share of frames the edge must appear in. The overlay never moves; nothing else holds this still. */
const EDGE_PERSISTENCE = 0.8;
/** Share of the line's length that must be edge. A border is straight; a head outline is not. */
const EDGE_COVERAGE = 0.6;

/**
 * Snap each side of the estimate to the overlay's actual border, if there is one.
 *
 * Two passes. The first finds candidate sides scored over the estimated span.
 * The second re-scores each side over the span the *other* two sides now
 * define, and requires the line to stop there: an overlay's border runs corner
 * to corner and no further, while a straight edge that belongs to the game —
 * a HUD panel, a wall — carries on past the cam's corner. Without that test
 * the left side of a bottom-right cam snapped to a static line in the game
 * 80px outside it.
 *
 * Returns null unless all four sides land on a border or on the frame edge —
 * a half-snapped rectangle is worse than an honest estimate.
 */
function refineByBorder(
  frames: Uint8Array[],
  width: number,
  height: number,
  face: Rect,
  estimate: Rect,
): Rect | null {
  const reachX = Math.round(face.w * 1.4);
  const reachY = Math.round(face.h * 1.4);
  const fx0 = Math.round(face.x);
  const fx1 = Math.round(face.x + face.w);
  const fy0 = Math.round(face.y);
  const fy1 = Math.round(face.y + face.h);

  const sides = (span: { x: [number, number]; y: [number, number] }) => ({
    left: findLine(frames, width, height, 'col', fx0 - 2, Math.max(1, fx0 - reachX), span.y),
    right: findLine(frames, width, height, 'col', fx1 + 2, Math.min(width - 1, fx1 + reachX), span.y),
    top: findLine(frames, width, height, 'row', fy0 - 2, Math.max(1, fy0 - reachY), span.x),
    bottom: findLine(frames, width, height, 'row', fy1 + 2, Math.min(height - 1, fy1 + reachY), span.x),
  });

  // Where no border is found the cam may run to the frame edge — but only if
  // the estimate already reached it.
  const edgeOr = (found: number | null, frameEdge: number, estimateEdge: number) =>
    found ?? (Math.abs(estimateEdge - frameEdge) < 2 ? frameEdge : null);

  const resolve = (found: ReturnType<typeof sides>, basis: Rect) => {
    const l = edgeOr(found.left, 0, basis.x);
    const r = edgeOr(found.right, width, basis.x + basis.w);
    const t = edgeOr(found.top, 0, basis.y);
    const b = edgeOr(found.bottom, height, basis.y + basis.h);
    if (l === null || r === null || t === null || b === null) return null;
    if (r - l < face.w * 1.1 || b - t < face.h * 1.1) return null;
    return { x: l, y: t, w: r - l, h: b - t };
  };

  const span = (r: Rect) => ({
    x: [Math.round(r.x), Math.round(r.x + r.w) - 1] as [number, number],
    y: [Math.round(r.y), Math.round(r.y + r.h) - 1] as [number, number],
  });

  const first = resolve(sides(span(estimate)), estimate);
  if (!first) return null;
  return resolve(sides(span(first)), first);
}

/**
 * Walk from `from` towards `to` and return the first line that fits an overlay
 * border: straight across `span`, present in nearly every sampled frame, and
 * ending where the span ends.
 */
function findLine(
  frames: Uint8Array[],
  width: number,
  height: number,
  axis: 'col' | 'row',
  from: number,
  to: number,
  span: [number, number],
): number | null {
  const along = axis === 'col' ? height : width;
  const across = axis === 'col' ? width : height;
  const s0 = Math.max(0, span[0]);
  const s1 = Math.min(along - 1, span[1]);
  if (s1 <= s0) return null;

  // Just beyond each end of the span. Where the span meets the frame edge
  // there is nothing beyond it to check, and that end is not held against it.
  const beyond = Math.max(4, Math.round((s1 - s0) * 0.3));
  const outside: Array<[number, number]> = [];
  if (s0 > 0) outside.push([Math.max(0, s0 - beyond), s0 - 1]);
  if (s1 < along - 1) outside.push([s1 + 1, Math.min(along - 1, s1 + beyond)]);

  // Share of frames in which the line is an edge along the given stretch.
  const persistence = (pos: number, a: number, b: number) => {
    let hits = 0;
    for (const f of frames) {
      let edgePixels = 0;
      for (let s = a; s <= b; s++) {
        const p = axis === 'col' ? f[s * width + pos] : f[pos * width + s];
        const q = axis === 'col' ? f[s * width + pos - 1] : f[(pos - 1) * width + s];
        if (Math.abs(p - q) >= EDGE_STEP) edgePixels++;
      }
      if (edgePixels / (b - a + 1) >= EDGE_COVERAGE) hits++;
    }
    return hits / frames.length;
  };

  const dir = to >= from ? 1 : -1;

  for (let pos = from; dir > 0 ? pos <= to : pos >= to; pos += dir) {
    if (pos < 1 || pos >= across) break;
    const inside = persistence(pos, s0, s1);
    if (inside < EDGE_PERSISTENCE) continue;

    // An overlay border stops at the corner; a line in the scene does not.
    const carriesOn = outside.some(([a, b]) => persistence(pos, a, b) >= 0.5);
    if (carriesOn) continue;

    // The first qualifying line outward from the face is the border. A live
    // camera image holds no straight line still across a whole video, so
    // nothing between the face and its frame survives the tests above — but
    // the game outside can: a HUD panel is a static rectangle too, and taking
    // the outermost line snapped the cam onto one.
    return pos;
  }
  return null;
}

/**
 * Sample frames across the whole video and look for a facecam.
 *
 * Seeks for each sample rather than decoding the video through an fps filter:
 * sixteen frames from an hour-long stream should cost sixteen seeks, not an
 * hour of decoding. Coordinates come back in source pixels.
 */
export async function detectFacecam(options: {
  filePath: string;
  durationSec: number;
  sourceWidth: number;
  sourceHeight: number;
  signal?: AbortSignal;
}): Promise<FacecamRegion | null> {
  const { durationSec, sourceWidth, sourceHeight } = options;
  if (durationSec <= 0 || sourceWidth <= 0 || sourceHeight <= 0) return null;

  const frames: Uint8Array[] = [];
  const size = GRID.width * GRID.height;

  for (let i = 0; i < SAMPLES; i++) {
    // Skip the first and last few percent: intros and end cards rarely show the cam.
    const t = durationSec * (0.04 + (0.92 * (i + 0.5)) / SAMPLES);
    const { stdout } = await runCommandBinary(
      env.FFMPEG_PATH,
      [
        '-hide_banner', '-nostdin', '-loglevel', 'error',
        '-ss', String(round(t, 3)),
        '-i', options.filePath,
        '-frames:v', '1',
        '-vf', `scale=${GRID.width}:${GRID.height}:flags=area`,
        '-pix_fmt', 'gray', '-f', 'rawvideo', '-',
      ],
      { signal: options.signal, timeoutMs: 60_000, maxStdoutBytes: size * 2 },
    );
    if (stdout.length >= size) frames.push(new Uint8Array(stdout.subarray(0, size)));
  }
  if (frames.length < SAMPLES / 2) return null;

  // Facecam faces are small, so this searches smaller windows than the tracker
  // and skips the large ones. The denser scale step is measured, not taste:
  // on drawn faces from 120 to 300px, the tracker's 1.15 step found three of
  // five and simply lowering the minimum found fewer still, because recall
  // depends on a window scale landing close to the face's. 1.08 found all
  // five, at ~0.6s a frame — paid once per video, not per clip.
  const perFrame: FaceBox[][] = [];
  for (const f of frames) {
    perFrame.push(await detectFacesAsync(f, GRID.width, GRID.height, { minSizeRatio: 0.06, maxSizeRatio: 0.32, scaleStep: 1.08 }));
  }
  const found = findFacecam(frames, perFrame, GRID.width, GRID.height);
  if (!found) return null;

  const sx = sourceWidth / GRID.width;
  const sy = sourceHeight / GRID.height;
  return {
    ...found,
    x: Math.round(found.x * sx),
    y: Math.round(found.y * sy),
    w: Math.round(found.w * sx),
    h: Math.round(found.h * sy),
  };
}

/** Whether a normalised point (0-1) falls inside a region given in source pixels. */
export function insideRegion(
  nx: number,
  ny: number,
  region: Rect,
  sourceWidth: number,
  sourceHeight: number,
): boolean {
  const x = nx * sourceWidth;
  const y = ny * sourceHeight;
  return x >= region.x && x <= region.x + region.w && y >= region.y && y <= region.y + region.h;
}
