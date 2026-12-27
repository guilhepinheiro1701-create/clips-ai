/**
 * What the numbers say across videos: groups compared by median, and each
 * video against the usual one of its platform. Pure and client-safe;
 * src/services/analytics.ts feeds it.
 */
export interface AnalysedVideo {
  platform: string;
  publishedAt: string | null;
  durationSec: number | null;
  hashtags: string[];
  project: string | null;
  momentKind: string | null;
  hook: string | null;
  score: number | null;
  metrics: Record<string, number | null>;
}

export const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/**
 * Where a video stopped, read from its views alone: the network shows it to a
 * first few hundred people, then to more only while they stay. A rule of thumb
 * from the man who runs the Viewx championships, not something a network says.
 */
export type StoppedAt = 'not_shown' | 'opening' | 'middle' | 'spread';
export function stoppedAt(views: number | null, publishedAt: string | null, now = Date.now()): StoppedAt | null {
  if (views === null) return null;
  if (views >= 10_000) return 'spread';
  // Younger than two days it may still be on its way.
  if (!publishedAt || now - Date.parse(publishedAt) < 48 * 3_600_000) return null;
  return views < 60 ? 'not_shown' : views < 1000 ? 'opening' : 'middle';
}

export const PATTERNS = ['platform', 'hour', 'weekday', 'duration', 'hashtag', 'project', 'moment_kind', 'score', 'hook_length'] as const;
export type Pattern = (typeof PATTERNS)[number];

const TZ = 'America/Sao_Paulo';
const hourOf = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' });
const weekdayOf = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long' });
const band = (v: number | null, edges: number[], unit: string) => {
  if (v === null) return [];
  const i = edges.findIndex((e) => v < e);
  return [i === 0 ? `under ${edges[0]}${unit}` : i < 0 ? `${edges.at(-1)}${unit} or more` : `${edges[i - 1]} to ${edges[i]}${unit}`];
};

function keysOf(v: AnalysedVideo, by: Pattern): string[] {
  const at = v.publishedAt ? new Date(v.publishedAt) : null;
  switch (by) {
    case 'platform': return [v.platform];
    case 'hour': return at ? [`${hourOf.format(at)}h`] : [];
    case 'weekday': return at ? [weekdayOf.format(at)] : [];
    case 'duration': return band(v.durationSec, [15, 30, 45, 60, 90], 's');
    case 'hashtag': return [...new Set(v.hashtags.map((t) => t.replace(/^#+/, '').toLowerCase()).filter(Boolean))];
    case 'project': return v.project ? [v.project] : [];
    case 'moment_kind': return v.momentKind ? [v.momentKind] : [];
    case 'score': return band(v.score, [50, 60, 70, 80, 90], '');
    case 'hook_length': return band(v.hook ? v.hook.split(/\s+/).filter(Boolean).length : null, [5, 9, 13], ' words');
  }
}

export interface Group {
  group: string;
  videos: number;
  median: number;
  best: number;
  /** Median of each video against its own platform's usual (1 = usual), so platforms of different size compare fairly. */
  against_usual: number | null;
  /** Fewer than 5 videos: a hint, not a finding. */
  weak: boolean;
}

/** `metric` compared between the groups of one trait, best first. */
export function patterns(list: AnalysedVideo[], by: Pattern, metric: string): Group[] {
  const measured = list.filter((v) => typeof v.metrics[metric] === 'number');
  const usual = new Map([...new Set(measured.map((v) => v.platform))].map((p) => [p, median(measured.filter((v) => v.platform === p).map((v) => v.metrics[metric]!))]));
  const groups = new Map<string, Array<{ value: number; ratio: number | null }>>();
  for (const v of measured) {
    const value = v.metrics[metric]!;
    const base = usual.get(v.platform);
    for (const key of keysOf(v, by)) groups.set(key, [...(groups.get(key) ?? []), { value, ratio: base ? value / base : null }]);
  }
  return [...groups]
    .map(([group, vs]) => {
      const ratio = median(vs.map((x) => x.ratio).filter((x): x is number => x !== null));
      return { group, videos: vs.length, median: Math.round(median(vs.map((x) => x.value))! * 10) / 10, best: Math.max(...vs.map((x) => x.value)), against_usual: ratio === null ? null : Math.round(ratio * 100) / 100, weak: vs.length < 5 };
    })
    .sort((a, b) => Number(a.weak) - Number(b.weak) || (b.against_usual ?? 0) - (a.against_usual ?? 0) || b.median - a.median);
}

/** Interactions for every 100 views. */
export function engagement(v: { views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null }): number | null {
  const parts = [v.likes, v.comments, v.shares, v.saves].filter((n): n is number => n !== null);
  return v.views && parts.length ? Math.round((parts.reduce((s, n) => s + n, 0) / v.views) * 10000) / 100 : null;
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SLOTS: Array<[from: number, to: number]> = [[0, 6], [6, 9], [9, 12], [12, 15], [15, 18], [18, 21], [21, 24]];

/** Median of videos against the usual of their network, for each weekday and time of day they went out (Brasília). */
export function heat(list: AnalysedVideo[], metric: string) {
  const measured = list.filter((v) => v.publishedAt && typeof v.metrics[metric] === 'number');
  const usual = new Map([...new Set(measured.map((v) => v.platform))].map((p) => [p, median(measured.filter((v) => v.platform === p).map((v) => v.metrics[metric]!))]));
  const cells = DAYS.map(() => SLOTS.map((): number[] => []));
  for (const v of measured) {
    const base = usual.get(v.platform);
    if (!base) continue;
    const at = new Date(v.publishedAt!);
    const hour = Number(hourOf.format(at));
    cells[DAYS.indexOf(weekdayOf.format(at))]![SLOTS.findIndex(([, to]) => hour < to)]!.push(v.metrics[metric]! / base);
  }
  const round = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);
  const slots = SLOTS.map(([from, to]) => `${from}h-${to}h`);
  const grid = cells.map((row, i) => ({ weekday: DAYS[i]!, values: row.map((c) => round(median(c))), videos: row.map((c) => c.length) }));
  const best = grid
    .flatMap((r) => r.values.map((v, i) => ({ weekday: r.weekday, slot: slots[i]!, against_usual: v, videos: r.videos[i]!, weak: r.videos[i]! < 5 })))
    .filter((c): c is typeof c & { against_usual: number } => c.against_usual !== null)
    .sort((a, b) => Number(a.weak) - Number(b.weak) || b.against_usual - a.against_usual)
    .slice(0, 5);
  return { slots, grid, best, videos: measured.length };
}
