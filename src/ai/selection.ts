/**
 * Clip selection.
 *
 * The scorer produces hundreds of overlapping high-scoring windows; almost all
 * of them are near-duplicates of each other. Selection uses maximal marginal
 * relevance: repeatedly take the best remaining candidate, but penalise it by
 * how much it overlaps in *time* and how similar it is in *content* to what we
 * already picked.
 */
import type { ClipCandidate } from '@/types';
import { timeIoU, overlapSeconds } from '@/lib/utils';
import { textSimilarity } from './linguistics';

export interface SelectionOptions {
  /** How many clips to return. */
  limit: number;
  /** Reject a candidate whose time IoU with a pick exceeds this. */
  maxTimeIoU?: number;
  /** Reject a candidate whose content cosine similarity exceeds this. */
  maxTextSimilarity?: number;
  /** Reject if more than this fraction of the candidate is already covered. */
  maxCoveredFraction?: number;
  /** Floor on the 0-100 score. */
  minScore?: number;
  /** Trades relevance (0) against diversity (1) in the MMR objective. */
  diversityLambda?: number;
}

export const SELECTION_PRESETS = {
  strict: { maxTimeIoU: 0.05, maxTextSimilarity: 0.42, maxCoveredFraction: 0.15, minScore: 62, diversityLambda: 0.4 },
  balanced: { maxTimeIoU: 0.12, maxTextSimilarity: 0.55, maxCoveredFraction: 0.28, minScore: 48, diversityLambda: 0.3 },
  broad: { maxTimeIoU: 0.22, maxTextSimilarity: 0.68, maxCoveredFraction: 0.42, minScore: 35, diversityLambda: 0.2 },
} as const;

export interface SelectionResult {
  selected: ClipCandidate[];
  /** Candidates that were considered but rejected, with the reason why. */
  rejected: Array<{ candidate: ClipCandidate; reason: string }>;
}

/**
 * How alike two clips are in what is *said* in them.
 *
 * This used to fall back to the title when a clip had no transcript. A clip
 * with no words has a generated name — "Action moment at 1:05" — and generated
 * names resemble each other by construction, so separate moments were being
 * thrown out as duplicates of each other. With nothing said, there is no
 * content to compare; overlap in time is still checked separately.
 */
function contentSimilarity(a: ClipCandidate, b: ClipCandidate): number {
  if (!a.transcript.trim() || !b.transcript.trim()) return 0;
  return textSimilarity(a.transcript, b.transcript);
}

export function selectClips(
  candidates: ClipCandidate[],
  options: SelectionOptions,
): SelectionResult {
  const {
    limit,
    maxTimeIoU = 0.12,
    maxTextSimilarity = 0.55,
    maxCoveredFraction = 0.28,
    minScore = 0,
    diversityLambda = 0.3,
  } = options;

  const rejected: SelectionResult['rejected'] = [];
  const pool = candidates
    .filter((c) => {
      if (c.end <= c.start) {
        rejected.push({ candidate: c, reason: 'Zero-length range' });
        return false;
      }
      if (c.score.total < minScore) {
        rejected.push({ candidate: c, reason: `Below score floor (${c.score.total} < ${minScore})` });
        return false;
      }
      return true;
    })
    .sort((a, b) => b.score.total - a.score.total || a.start - b.start);

  const selected: ClipCandidate[] = [];

  while (selected.length < limit && pool.length) {
    let bestIdx = -1;
    let bestValue = -Infinity;
    let bestRejection: string | null = null;

    for (let i = 0; i < pool.length; i++) {
      const cand = pool[i];
      let maxPenalty = 0;
      let hardReject: string | null = null;

      for (const picked of selected) {
        const iou = timeIoU(cand.start, cand.end, picked.start, picked.end);
        if (iou > maxTimeIoU) {
          hardReject = 'Overlaps an already-selected clip';
          break;
        }
        const covered = overlapSeconds(cand.start, cand.end, picked.start, picked.end) / (cand.end - cand.start);
        if (covered > maxCoveredFraction) {
          hardReject = 'Mostly contained in an already-selected clip';
          break;
        }
        const sim = contentSimilarity(cand, picked);
        if (sim > maxTextSimilarity) {
          hardReject = 'Too similar in content to an already-selected clip';
          break;
        }
        maxPenalty = Math.max(maxPenalty, Math.max(iou, sim, covered));
      }

      if (hardReject) {
        if (bestIdx === -1 && bestRejection === null) bestRejection = hardReject;
        continue;
      }

      // MMR: relevance minus similarity to the already-selected set.
      const value = (1 - diversityLambda) * (cand.score.total / 100) - diversityLambda * maxPenalty;
      if (value > bestValue) {
        bestValue = value;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break; // nothing left that clears the diversity bar.

    const [picked] = pool.splice(bestIdx, 1);
    selected.push(picked);
  }

  // Record why everything left over did not make it.
  for (const c of pool) {
    const conflict = selected.find(
      (s) =>
        timeIoU(c.start, c.end, s.start, s.end) > maxTimeIoU ||
        overlapSeconds(c.start, c.end, s.start, s.end) / (c.end - c.start) > maxCoveredFraction ||
        contentSimilarity(c, s) > maxTextSimilarity,
    );
    rejected.push({
      candidate: c,
      reason: conflict ? 'Duplicate of a higher-scoring clip' : 'Outranked by higher-scoring clips',
    });
  }

  selected.sort((a, b) => b.score.total - a.score.total);
  return { selected, rejected };
}

/**
 * How many clips to aim for when the user picked "auto": roughly one clip per
 * 4 minutes of source, bounded to a sane range.
 */
export function autoClipCount(videoDurationSec: number): number {
  const minutes = videoDurationSec / 60;
  if (minutes <= 2) return 1;
  if (minutes <= 5) return 3;
  if (minutes <= 12) return 5;
  if (minutes <= 30) return 8;
  if (minutes <= 60) return 12;
  return Math.min(20, Math.round(minutes / 5));
}
