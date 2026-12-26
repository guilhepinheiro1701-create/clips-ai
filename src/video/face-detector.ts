/**
 * The subject detector that looks for actual faces.
 *
 * Saliency follows whatever moves and has detail, which on a talking head is
 * usually the face but on a gameplay capture is the HUD, and on anyone
 * gesturing is their hands. This runs the Haar cascade over sampled frames and
 * follows heads.
 *
 * Three things make it usable rather than merely correct:
 *
 *   - Faces are tracked between samples, so a frame where the detector blinks
 *     does not send the crop somewhere else and back.
 *   - Heads turned to one side are searched for where no frontal face is found.
 *   - With more than one face, the one whose mouth is moving is marked as
 *     speaking. That is what lets a two-person podcast cut to whoever is
 *     talking instead of sitting between them.
 *
 * When a clip has too few frames with a face in them — a screen recording, a
 * back-of-head shot, an animation — it hands the whole clip to the saliency
 * detector rather than producing a jittery mix of the two.
 */
import { clamp, round } from '@/lib/utils';
import type { DetectedFace } from '@/types';
import { detectFacesAsync, detectProfilesAsync, type FaceBox } from './faces';
import {
  SaliencySubjectDetector,
  sampleGrayFrames,
  type DetectSubjectsInput,
  type SubjectDetector,
} from './saliency';

/**
 * Big enough for a 24x24 window to land on a head, small enough to stay fast.
 *
 * Chosen by measurement rather than by feel: against heads occupying 12% to
 * 37% of the frame height, 640x360 found four of five sizes and 480x270 only
 * three, for the same ~90ms per frame. Heads much below a sixth of the frame
 * height are still missed, which is what the saliency fallback is for.
 */
const FACE_GRID = { width: 640, height: 360 };

/**
 * Below this share of frames carrying a face, the clip is not a face clip.
 * Mixing the two detectors mid-clip looks like a fault, so it is all or nothing.
 */
const MIN_FACE_COVERAGE = 0.25;

/**
 * What a profile has to look like to count. Measured on podcast footage: a
 * head turned to the next person fires 3 to 12 windows at 0.37 of the frame's
 * height or more, a microphone 3 to 5 windows at about 0.2.
 */
const PROFILE_OPTIONS = { minSizeRatio: 0.25, minNeighbours: 3 };

/** One in this many face-less frames is searched for a profile first. */
const PROFILE_PROBE = 4;

interface Track {
  id: number;
  box: FaceBox;
  /** Frames since this track was last actually seen. */
  missing: number;
  /** Rolling mouth-region motion, the speaking signal. */
  mouthMotion: number;
}

export class FaceSubjectDetector implements SubjectDetector {
  readonly id = 'faces';
  readonly label = 'Frontal face detection';

  private readonly fallback = new SaliencySubjectDetector();

  async detect(input: DetectSubjectsInput): Promise<DetectedFace[]> {
    const { frames, width, height, fps } = await sampleGrayFrames(input, FACE_GRID);
    if (!frames.length) return [];

    const perFrame: FaceBox[][] = [];
    for (const frame of frames) {
      const found = await detectFacesAsync(frame, width, height);
      perFrame.push(found);
    }
    await fillProfiles(perFrame, frames, width, height);
    const framesWithFace = perFrame.filter((found) => found.length).length;

    if (framesWithFace / frames.length < MIN_FACE_COVERAGE) {
      return this.fallback.detect(input);
    }

    return toDetections(perFrame, frames, width, height, fps, input.start);
  }
}

/**
 * Looks for a turned head in the frames where no frontal face was found.
 *
 * Without it a guest who talks to the person beside them has no face at all,
 * and the crop follows their hands. A profile search costs twice a frontal
 * one, so a few frames are tried first: gameplay and screen recordings, with
 * no head in any of them, stop there.
 */
async function fillProfiles(perFrame: FaceBox[][], frames: Uint8Array[], width: number, height: number): Promise<void> {
  const empty = perFrame.flatMap((found, i) => (found.length ? [] : [i]));
  const probe = empty.filter((_, n) => n % PROFILE_PROBE === 0);
  const search = async (indices: number[]) => {
    let hits = 0;
    for (const i of indices) {
      const [best] = await detectProfilesAsync(frames[i]!, width, height, PROFILE_OPTIONS);
      if (!best) continue;
      perFrame[i] = [best];
      hits++;
    }
    return hits;
  };
  if (!(await search(probe))) return;
  await search(empty.filter((_, n) => n % PROFILE_PROBE !== 0));
}

function toDetections(
  perFrame: FaceBox[][],
  frames: Uint8Array[],
  width: number,
  height: number,
  fps: number,
  startSec: number,
): DetectedFace[] {
  const out: DetectedFace[] = [];
  let tracks: Track[] = [];
  let nextId = 1;

  for (let i = 0; i < perFrame.length; i++) {
    const boxes = perFrame[i];
    const previousFrame = i > 0 ? frames[i - 1] : null;

    // Match each detection to the nearest existing track, so identities — and
    // with them the speaking signal — survive between frames.
    const matched = new Set<number>();
    for (const box of boxes) {
      const track = bestMatch(tracks, box);
      if (track && !matched.has(track.id)) {
        track.box = box;
        track.missing = 0;
        matched.add(track.id);
      } else {
        const fresh: Track = { id: nextId++, box, missing: 0, mouthMotion: 0 };
        tracks.push(fresh);
        matched.add(fresh.id);
      }
    }

    // A track not seen this frame keeps its last position briefly. Dropping it
    // immediately is what makes a crop snap away on a single missed frame.
    for (const track of tracks) {
      if (!matched.has(track.id)) track.missing++;
    }
    tracks = tracks.filter((t) => t.missing <= 2);

    if (previousFrame) {
      for (const track of tracks) {
        const motion = mouthMotion(frames[i], previousFrame, width, height, track.box);
        // Smoothed, so one loud frame does not flip who is speaking.
        track.mouthMotion = track.mouthMotion * 0.6 + motion * 0.4;
      }
    }

    const speaker = tracks.reduce<Track | null>(
      (best, t) => (!best || t.mouthMotion > best.mouthMotion ? t : best),
      null,
    );

    const t = round(startSec + i / fps, 3);
    for (const track of tracks) {
      if (track.missing > 0) continue; // only report what was actually seen
      out.push({
        t,
        // The box's top-left corner, as every DetectedFace carries it (the
        // reframer adds half the size for the centre). Reporting the centre
        // here put every face-tracked crop half a face off to one side.
        x: round(clamp(track.box.x / width, 0, 1), 4),
        y: round(clamp(track.box.y / height, 0, 1), 4),
        w: round(clamp(track.box.w / width, 0, 1), 4),
        h: round(clamp(track.box.h / height, 0, 1), 4),
        // More overlapping hits means a more certain face; cap so a very
        // strong detection does not read as more than certain.
        confidence: round(clamp(0.5 + track.box.neighbours * 0.08, 0.5, 0.99), 3),
        speaking: speaker != null && track.id === speaker.id && speaker.mouthMotion > 0.6,
      });
    }
  }

  return out;
}

function bestMatch(tracks: Track[], box: FaceBox): Track | null {
  let best: Track | null = null;
  let bestScore = 0.25; // below this it is a different face, not the same one
  for (const track of tracks) {
    const score = iou(track.box, box);
    if (score > bestScore) {
      best = track;
      bestScore = score;
    }
  }
  return best;
}

function iou(a: FaceBox, b: FaceBox): number {
  const overlapX = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const overlapY = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const intersection = overlapX * overlapY;
  if (!intersection) return 0;
  return intersection / (a.w * a.h + b.w * b.h - intersection);
}

/**
 * How much the lower third of a face box changed since the previous frame.
 *
 * That is where the mouth is. Using the whole box would score a nod or a
 * lighting change as speech.
 */
function mouthMotion(
  frame: Uint8Array,
  previous: Uint8Array,
  width: number,
  height: number,
  box: FaceBox,
): number {
  const top = Math.min(height - 1, Math.round(box.y + box.h * 0.6));
  const bottom = Math.min(height, Math.round(box.y + box.h));
  const left = Math.max(0, Math.round(box.x + box.w * 0.2));
  const right = Math.min(width, Math.round(box.x + box.w * 0.8));
  if (bottom <= top || right <= left) return 0;

  let total = 0;
  let count = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const at = y * width + x;
      total += Math.abs(frame[at] - previous[at]);
      count++;
    }
  }
  return count ? total / count : 0;
}
