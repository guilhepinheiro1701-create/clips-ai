/**
 * Learning from what a user keeps.
 *
 * Two things are learned per user, separately for videos, stream Shorts and
 * stream long-form, because taste differs between them:
 *
 * - **Taste**: which factor profile the clips they render have, against the
 *   ones they delete. It is a linear discriminant over the factor scores
 *   (diagonal covariance — a few dozen examples cannot support more), and it
 *   moves a new clip's score by at most a few points toward or away from
 *   what this user picks. It never turns a weak clip into a strong one; it
 *   breaks ties the way the user would.
 * - **Edge habits**: how far they move the start and end of the clips. Someone
 *   who always pulls the start back four seconds wants more setup.
 *
 * Both are shrunk toward "no change" while there is little evidence, and do
 * nothing at all below a minimum.
 */
import { clamp, round } from '@/lib/utils';

export const MIN_EACH_SIDE = 3;
export const MAX_TASTE_POINTS = 8;
export const MIN_TRIMS = 3;
/** An edge moved further than this (short clips) made another clip of it: that says nothing about habits. */
export const RECUT_SEC = 8;

export type FeedbackFamily = 'video' | 'shorts' | 'long';

export interface FeedbackExample {
  kind: 'kept' | 'rejected';
  factors: Record<string, number>;
}

export interface TasteModel {
  weights: Record<string, number>;
  center: Record<string, number>;
  /** Typical |discriminant| on the examples — what one "unit" of taste is. */
  scale: number;
  /** 0-1: how much the evidence is trusted. */
  strength: number;
  kept: number;
  rejected: number;
  /** The factors that most separate kept from rejected, strongest first. */
  drivers: Array<{ factor: string; direction: 1 | -1 }>;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

export function learnTaste(examples: FeedbackExample[]): TasteModel | null {
  const kept = examples.filter((e) => e.kind === 'kept');
  const rejected = examples.filter((e) => e.kind === 'rejected');
  if (kept.length < MIN_EACH_SIDE || rejected.length < MIN_EACH_SIDE) return null;

  // Only factors most examples carry: an old scorer version or a different
  // source type must not make a missing factor look like a zero.
  const counts = new Map<string, number>();
  for (const e of examples) {
    for (const [k, v] of Object.entries(e.factors)) if (Number.isFinite(v)) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const keys = [...counts].filter(([, n]) => n >= examples.length * 0.8).map(([k]) => k);
  if (!keys.length) return null;

  const weights: Record<string, number> = {};
  const center: Record<string, number> = {};
  const diffs: Record<string, number> = {};
  for (const k of keys) {
    const a = kept.map((e) => e.factors[k]).filter(Number.isFinite);
    const b = rejected.map((e) => e.factors[k]).filter(Number.isFinite);
    const ma = mean(a);
    const mb = mean(b);
    const pooled = (a.reduce((s, x) => s + (x - ma) ** 2, 0) + b.reduce((s, x) => s + (x - mb) ** 2, 0)) / Math.max(1, a.length + b.length - 2);
    // The ridge keeps a factor that happens to be constant from dominating.
    weights[k] = (ma - mb) / (pooled + 0.02);
    center[k] = (ma + mb) / 2;
    diffs[k] = ma - mb;
  }

  const model = { weights, center, scale: 1 };
  const ts = examples.map((e) => discriminant(model, e.factors));
  const scale = mean(ts.map(Math.abs));
  if (!(scale > 1e-6)) return null;
  const m = Math.min(kept.length, rejected.length);
  // In factor units: a kept clip scoring 0.1 higher on average is a preference.
  const drivers = Object.entries(diffs)
    .filter(([, d]) => Math.abs(d) >= 0.08)
    .sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))
    .slice(0, 3)
    .map(([factor, d]) => ({ factor, direction: (d > 0 ? 1 : -1) as 1 | -1 }));
  return {
    weights,
    center,
    scale,
    strength: round(m / (m + 8), 3),
    kept: kept.length,
    rejected: rejected.length,
    drivers,
  };
}

function discriminant(model: Pick<TasteModel, 'weights' | 'center'>, factors: Record<string, number>): number {
  let t = 0;
  for (const [k, w] of Object.entries(model.weights)) {
    const x = factors[k];
    if (Number.isFinite(x)) t += w * (x - model.center[k]);
  }
  return t;
}

/** Score points (±MAX_TASTE_POINTS) a clip with these factors gains or loses. */
export function tasteAdjustment(model: TasteModel, factors: Record<string, number>): number {
  const t = discriminant(model, factors) / model.scale;
  return round(MAX_TASTE_POINTS * model.strength * Math.tanh(t / 1.5), 1);
}

export function applyTaste<T extends { score: { total: number; highlights: string[]; factors: object } }>(
  candidates: T[],
  model: TasteModel | null,
): T[] {
  if (!model) return candidates;
  return candidates.map((c) => {
    const adj = tasteAdjustment(model, c.score.factors as Record<string, number>);
    if (adj === 0) return c;
    const total = round(clamp(c.score.total + adj, 0, 99), 1);
    const highlights =
      adj >= 2.5 && c.score.highlights.length < 4 && !c.score.highlights.includes('Like the clips you keep')
        ? [...c.score.highlights, 'Like the clips you keep']
        : c.score.highlights;
    return { ...c, score: { ...c.score, total, highlights } };
  });
}

// ---------------------------------------------------------------------------

export interface EdgeHabit {
  /** Seconds to move the start by (negative = earlier, more setup). */
  startOffset: number;
  /** Seconds to move the end by (positive = later, more aftermath). */
  endOffset: number;
  examples: number;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/**
 * The typical move, from the median (one clip the user extended by a minute
 * says little about the rest) shrunk toward zero and capped per family.
 */
export function learnEdges(trims: Array<{ startDelta: number; endDelta: number }>, family: FeedbackFamily): EdgeHabit | null {
  const usable = trims.filter(
    (t) => Number.isFinite(t.startDelta) && Number.isFinite(t.endDelta) && (family === 'long' || Math.max(Math.abs(t.startDelta), Math.abs(t.endDelta)) <= RECUT_SEC),
  );
  if (usable.length < MIN_TRIMS) return null;
  const cap = family === 'long' ? 30 : 2.5;
  const shrink = usable.length / (usable.length + 4);
  const startOffset = round(clamp(median(usable.map((t) => t.startDelta)) * shrink, -cap, cap), 2);
  const endOffset = round(clamp(median(usable.map((t) => t.endDelta)) * shrink, -cap, cap), 2);
  if (Math.abs(startOffset) < 0.4 && Math.abs(endOffset) < 0.4) return null;
  return { startOffset, endOffset, examples: usable.length };
}

/**
 * A window moved by the user's habit, landing on sentence edges: the start
 * on the start of a line, the end on the end of one. An edge with no line
 * near where the habit puts it stays where it was, and the result keeps to
 * the bounds, the length limits, and (for stream Shorts) the peak.
 */
export function nudgeWindow(
  window: { start: number; end: number },
  habit: EdgeHabit | null,
  lines: Array<{ start: number; end: number }>,
  bounds: { lo: number; hi: number; minSec: number; maxSec: number; keep?: { start: number; end: number } },
): { start: number; end: number } {
  if (!habit) return window;
  const reach = Math.max(1.5, Math.abs(habit.startOffset) * 0.5, Math.abs(habit.endOffset) * 0.5);
  const nearest = (target: number, pick: (l: { start: number; end: number }) => number) => {
    let best: number | null = null;
    for (const l of lines) {
      const v = pick(l);
      if (Math.abs(v - target) <= reach && (best === null || Math.abs(v - target) < Math.abs(best - target))) best = v;
    }
    return best;
  };
  let start = window.start;
  let end = window.end;
  if (Math.abs(habit.startOffset) >= 0.4) {
    const s = nearest(window.start + habit.startOffset, (l) => l.start);
    if (s !== null && Math.sign(s - window.start) === Math.sign(habit.startOffset)) start = s;
  }
  if (Math.abs(habit.endOffset) >= 0.4) {
    const e = nearest(window.end + habit.endOffset, (l) => l.end);
    if (e !== null && Math.sign(e - window.end) === Math.sign(habit.endOffset)) end = e + 0.25;
  }
  start = Math.max(bounds.lo, start);
  end = Math.min(bounds.hi, end);
  const length = end - start;
  if (length < bounds.minSec || length > bounds.maxSec) return window;
  if (bounds.keep && (start > bounds.keep.start || end < bounds.keep.end)) return window;
  return { start: round(start, 3), end: round(end, 3) };
}

/**
 * What was learned, in words a model can use: discovery and the stream judge
 * then propose clips this user would keep, not only score them that way after.
 */
/** A clip the user kept or deleted, as the judge is shown it. */
export interface ClipExample {
  title: string | null;
  excerpt: string;
}

export interface ClipExamples {
  kept: ClipExample[];
  rejected: ClipExample[];
  /** What the audience did: the owner's posted clips that ran furthest, and the ones people were shown and passed on. */
  watched?: ClipExample[];
  ignored?: ClipExample[];
}

/**
 * The user's own recent verdicts, as examples for the judge. A list of
 * factors ("more surprise, less information") says what this creator likes in
 * the abstract; three clips they kept and three they deleted show it — and a
 * small model calibrates on examples far better than on adjectives.
 */
export function examplesPrompt(examples: ClipExamples | null | undefined): string | null {
  if (!examples) return null;
  const line = (tag: string, e: ClipExample) =>
    `- ${tag}: ${e.title ? `"${e.title}" — ` : ''}"${e.excerpt.replace(/\s+/g, ' ').trim().slice(0, 220)}${e.excerpt.length > 220 ? '…' : ''}"`;
  const own = examples.kept.length + examples.rejected.length >= 2;
  const crowd = (examples.watched?.length ?? 0) >= 2;
  if (!own && !crowd) return null;
  return [
    ...(own
      ? [
          'What this creator did with earlier clips (judge the way they would — like the kept ones, unlike the deleted ones):',
          ...examples.kept.map((e) => line('KEPT', e)),
          ...examples.rejected.map((e) => line('DELETED', e)),
        ]
      : []),
    ...(crowd
      ? [
          'What the audience did with this creator\'s posted clips (views weigh more than taste: look for what the watched ones share):',
          ...examples.watched!.map((e) => line('WATCHED', e)),
          ...(examples.ignored ?? []).map((e) => line('IGNORED', e)),
        ]
      : []),
  ].join('\n');
}

export function preferencePrompt(
  learned: { taste: TasteModel | null; edges: EdgeHabit | null; examples?: ClipExamples | null } | null | undefined,
  label: (factor: string) => string,
): string | null {
  if (!learned) return null;
  const shown = examplesPrompt(learned.examples);
  const parts: string[] = [];
  if (learned.taste?.drivers.length) {
    parts.push(
      `this creator usually keeps clips with ${learned.taste.drivers
        .map((d) => `${d.direction > 0 ? 'more' : 'less'} ${label(d.factor).toLowerCase()}`)
        .join(', ')}`,
    );
  }
  if (learned.edges) {
    if (learned.edges.startOffset <= -1) parts.push('they like more setup before the moment');
    if (learned.edges.startOffset >= 1) parts.push('they cut straight to the moment');
    if (learned.edges.endOffset >= 1) parts.push('they let the reaction play out after it');
    if (learned.edges.endOffset <= -1) parts.push('they end right on the payoff');
  }
  const habits = parts.length ? `From their past edits: ${parts.join('; ')}.` : null;
  return [habits, shown].filter(Boolean).join('\n') || null;
}

/** Verdicts on one channel's clips before its own taste counts double. */
export const CHANNEL_MIN_VERDICTS = 8;

/** A channel name as stored with feedback: case and spacing do not make a new channel. */
export function channelKey(name: string | null | undefined): string | null {
  const k = name?.trim().toLowerCase().replace(/\s+/g, ' ');
  return k ? k.slice(0, 80) : null;
}

/**
 * Per-channel taste. What makes a good clip of a chatty IRL streamer is not
 * what makes one of a tactical shooter: someone clipping several channels
 * keeps different things from each. Once a channel has enough verdicts of its
 * own, its rows count twice next to everything else the user decided — so the
 * profile leans to that channel without forgetting the rest, and a new channel
 * starts from the user's general taste.
 */
export function weighForChannel<T extends { kind: string; channel?: string | null }>(
  rows: T[],
  channel: string | null | undefined,
): { rows: T[]; ownVerdicts: number; applied: boolean } {
  const key = channelKey(channel);
  if (!key) return { rows, ownVerdicts: 0, applied: false };
  const own = rows.filter((r) => channelKey(r.channel) === key);
  const ownVerdicts = own.filter((r) => r.kind === 'kept' || r.kind === 'rejected').length;
  if (ownVerdicts < CHANNEL_MIN_VERDICTS) return { rows, ownVerdicts, applied: false };
  return { rows: [...rows, ...own], ownVerdicts, applied: true };
}

/** A posted clip and how many people it reached. */
export interface PostedClip {
  platform: string;
  views: number;
  title: string | null;
  excerpt: string;
  durationSec: number;
}

/** Fewer views than this and the network never showed it to anyone: that judges the channel's reach that day, not the clip. */
export const SHOWN_VIEWS = 100;
/** Shown clips on one network before they are compared. */
export const MIN_POSTED = 8;

/**
 * The clips the audience chose, and the ones it passed on. Each is compared
 * with the others of its own network (a thousand views is little on one and a
 * lot on another), and one clip posted on several counts once, at its best.
 */
export function audienceExamples(posts: PostedClip[], each = 3): { watched: ClipExample[]; ignored: ClipExample[] } {
  const best = new Map<string, { post: PostedClip; ratio: number }>();
  for (const platform of new Set(posts.map((p) => p.platform))) {
    const shown = posts.filter((p) => p.platform === platform && p.views >= SHOWN_VIEWS && p.excerpt.length >= 40);
    if (shown.length < MIN_POSTED) continue;
    const usual = median(shown.map((p) => p.views));
    for (const post of shown) {
      const ratio = post.views / usual;
      const before = best.get(post.excerpt);
      if (!before || before.ratio < ratio) best.set(post.excerpt, { post, ratio });
    }
  }
  const ranked = [...best.values()].sort((a, b) => b.ratio - a.ratio);
  const show = ({ post }: { post: PostedClip }): ClipExample => ({ title: [post.title, `${Math.round(post.durationSec)} s, ${post.views} views`].filter(Boolean).join(', '), excerpt: post.excerpt });
  return {
    watched: ranked.filter((r) => r.ratio >= 1.2).slice(0, each).map(show),
    ignored: ranked.filter((r) => r.ratio <= 0.5).slice(-each).reverse().map(show),
  };
}
