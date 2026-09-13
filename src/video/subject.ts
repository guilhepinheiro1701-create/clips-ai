/**
 * Which subject detector the pipeline uses.
 *
 * Kept apart from both implementations so the face detector can import the
 * saliency one as its fallback without the two importing each other.
 */
import { env } from '@/lib/env';
import { SaliencySubjectDetector, type SubjectDetector } from './saliency';
import { FaceSubjectDetector } from './face-detector';

let override: SubjectDetector | null = null;
let cached: SubjectDetector | null = null;

export function getSubjectDetector(): SubjectDetector {
  if (override) return override;
  if (!cached) {
    // Face detection falls back to saliency by itself when a clip has no
    // faces in it, so this is the better default; the switch exists for
    // anyone who wants the old behaviour or is chasing a performance problem.
    cached = env.FACE_DETECTION ? new FaceSubjectDetector() : new SaliencySubjectDetector();
  }
  return cached;
}

/** Registration point for a different detector, and for tests. */
export function setSubjectDetector(next: SubjectDetector | null) {
  override = next;
}
