/**
 * The order of the clip grid, and the kinds it can be narrowed to.
 *
 * OpusClip sorts by score or by time and filters by tag; Eklipse groups by
 * moment type. Here: the pipeline's ranking (the default — its order already
 * blends the score, the AI's comparison and this user's taste), the plain
 * score, or where the clip sits in the video; and a filter per moment kind
 * present in the project.
 */
export type ClipSort = 'rank' | 'score' | 'time';

interface Sortable {
  index: number;
  start: number;
  momentKind: string | null;
  score: { total: number } | null;
}

export function orderClips<T extends Sortable>(clips: T[], sort: ClipSort, kind: string | null = null): T[] {
  const shown = kind ? clips.filter((c) => (c.momentKind ?? 'other') === kind) : [...clips];
  const by: Record<ClipSort, (a: T, b: T) => number> = {
    rank: (a, b) => a.index - b.index,
    score: (a, b) => (b.score?.total ?? -1) - (a.score?.total ?? -1) || a.index - b.index,
    time: (a, b) => a.start - b.start || a.index - b.index,
  };
  return shown.sort(by[sort]);
}

/** The kinds present, most common first, with how many clips each has. */
export function clipKinds(clips: Array<Pick<Sortable, 'momentKind'>>): Array<{ kind: string; count: number }> {
  const counts = new Map<string, number>();
  for (const c of clips) {
    const k = c.momentKind ?? 'other';
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
}
