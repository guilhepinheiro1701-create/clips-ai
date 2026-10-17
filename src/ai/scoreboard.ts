/**
 * How good the suggestions are, measured by what the user did with them.
 *
 * Every render is a "kept", every delete of an unrendered clip a "rejected",
 * every edge move a "trimmed" (see feedback.ts). From those:
 *
 *   - hit rate: of the clips the user judged, the share they kept;
 *   - top-5 hit rate: the same for the pipeline's first five picks of each
 *     project — whether the ranking puts the good ones first;
 *   - edge shift: how far the user typically moves an edge (seconds; lower
 *     means the cuts land where they want them).
 *
 * Each also by month, so a change to the algorithm or the AI can be judged by
 * whether the next month's numbers move.
 */
export interface FeedbackRow {
  kind: string;
  family: string;
  rank: number | null;
  startDelta: number | null;
  endDelta: number | null;
  createdAt: Date;
}

export interface QualityNumbers {
  kept: number;
  rejected: number;
  trimmed: number;
  /** 0-1, null without verdicts. */
  hitRate: number | null;
  /** 0-1 over ranks 0-4, null without verdicts there. */
  topHitRate: number | null;
  /** Median seconds an edge was moved, null without trims. */
  edgeShiftSec: number | null;
}

export interface Scoreboard {
  overall: QualityNumbers;
  byFamily: Record<string, QualityNumbers>;
  /** Oldest first: "2026-09", … */
  byMonth: Array<{ period: string } & QualityNumbers>;
}

const TOP = 5;

function numbers(rows: FeedbackRow[]): QualityNumbers {
  const kept = rows.filter((r) => r.kind === 'kept');
  const rejected = rows.filter((r) => r.kind === 'rejected');
  const trims = rows.filter((r) => r.kind === 'trimmed' && r.startDelta !== null && r.endDelta !== null);
  const judged = kept.length + rejected.length;
  const topKept = kept.filter((r) => r.rank !== null && r.rank < TOP).length;
  const topJudged = topKept + rejected.filter((r) => r.rank !== null && r.rank < TOP).length;
  const shifts = trims.map((r) => (Math.abs(r.startDelta!) + Math.abs(r.endDelta!)) / 2).sort((a, b) => a - b);
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return {
    kept: kept.length,
    rejected: rejected.length,
    trimmed: trims.length,
    hitRate: judged ? round(kept.length / judged) : null,
    topHitRate: topJudged ? round(topKept / topJudged) : null,
    edgeShiftSec: shifts.length ? Math.round(shifts[Math.floor((shifts.length - 1) / 2)] * 10) / 10 : null,
  };
}

const period = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

export function computeScoreboard(rows: FeedbackRow[], months = 6): Scoreboard {
  const families = [...new Set(rows.map((r) => r.family))];
  const periods = [...new Set(rows.map((r) => period(r.createdAt)))].sort().slice(-months);
  return {
    overall: numbers(rows),
    byFamily: Object.fromEntries(families.map((f) => [f, numbers(rows.filter((r) => r.family === f))])),
    byMonth: periods.map((p) => ({ period: p, ...numbers(rows.filter((r) => period(r.createdAt) === p)) })),
  };
}
