/**
 * Finding long videos in a broadcast: the periods.
 *
 * A Short is a moment; a long video is a *stretch* — a match from lobby to
 * scoreboard, a whole react to one video, a story told over twenty minutes.
 * Those have edges you can see: the category changes (Twitch's chapters),
 * the picture changes (game HUD → browser window → "be right back" card),
 * and between them the stream goes quiet. So instead of peaks, this looks
 * for *boundaries*, cuts the broadcast into periods, and keeps the few that
 * held the audience all the way through.
 *
 * Finding only two or three in an evening is the expected result, not a
 * failure: most of a stream does not stand on its own as a video.
 *
 * Signals, per ten-second step:
 *   - chapter edges (hard boundaries);
 *   - visual novelty — how different the next minute looks from the last;
 *   - dead air — a still picture with the streamer silent (BRB, pauses);
 *   - engagement — chat activity and reactions against the stream's median,
 *     and how many Shorts-grade peaks the stretch contains.
 */
import type { ChatMessage, VodChapter, VodMoment, VodTimeline } from './types';
import { hypeCurve, sampleChat } from './moments';
import { signatureDistance } from './scan';
import { REACTION_KINDS } from './types';
import { REACTION_WEIGHTS } from './reactions';
import { mapActivities, activityAt, type StreamActivity } from './activities';
import type { ProcessingOptions } from '@/types';

export interface LongOptions {
  minSec: number;
  maxSec: number;
  target: number;
  lagSec: number;
  chapters: VodChapter[];
  messages: ChatMessage[] | null;
  /** The preset's rules for long videos (lib/preset-params.ts). */
  rules?: ProcessingOptions['long'];
  /** What the AI saw on screen, to name the activities. */
  tags?: Array<{ t: number; tag: string }>;
}

/** Seconds per step of the coarse grid. */
const STEP = 10;

export interface Period {
  start: number;
  end: number;
  score: number;
  label: string | null;
  reasons: string[];
  /** The step where the activity this period belongs to began. */
  activity: number;
}

/**
 * "auto" for long mode: about one an hour, two to eight. A six-hour stream
 * that moved through a react, two games and a chat holds more than the
 * three this used to ask for.
 */
export function autoLongCount(durationSec: number): number {
  return Math.max(2, Math.min(8, Math.round(durationSec / 3600)));
}

export function findLongPeriods(
  timeline: VodTimeline,
  options: LongOptions,
): { moments: VodMoment[]; periods: Period[]; boundaries: number[]; activities: StreamActivity[] } {
  const rules = options.rules ?? {};
  const steps = Math.max(1, Math.ceil(timeline.durationSec / STEP));
  const curve = hypeCurve(timeline, options.lagSec, options.chapters);
  const perStep = (series: number[] | null, reduce: 'mean' | 'max' = 'mean') =>
    series ? coarsen(series, timeline.binSec, steps, reduce) : null;

  const chat = perStep(timeline.chat);
  const loud = perStep(timeline.loudness);
  const motion = perStep(timeline.motion);
  const hype = perStep(curve.hype, 'max')!;
  const reactions = timeline.reactions
    ? perStep(
        timeline.chat!.map((_, i) => REACTION_KINDS.reduce((s, k) => s + REACTION_WEIGHTS[k] * timeline.reactions![k][i], 0)),
      )
    : null;
  const signature = timeline.signature ? coarseSignature(timeline.signature, timeline.binSec, steps) : null;

  // --- Dead air: a still picture and a silent streamer -----------------------
  const loudMedian = loud ? quantile(loud, 0.5) : 0;
  const dead = new Array<boolean>(steps).fill(false);
  // "Starting soon" and "ending" screens play music over a still picture, so
  // near the edges of the broadcast a still picture alone is enough.
  const edge = Math.round(20 * 60 / STEP);
  for (let i = 0; i < steps; i++) {
    const still = motion ? motion[i] < 0.004 : false;
    const silent = loud ? loud[i] < loudMedian - 12 : false;
    const atEdge = i < edge || i >= steps - edge;
    dead[i] = (still && (silent || atEdge)) || (silent && !motion && (chat ? chat[i] < quantile(chat, 0.1) : false));
  }
  // Only stretches of a minute or more count; a breath is not a break.
  smoothRuns(dead, 6);

  // --- Boundaries ------------------------------------------------------------
  const cuts = new Map<number, number>(); // step → strength
  for (const c of options.chapters) {
    const at = Math.round(c.start / STEP);
    if (at > 0 && at < steps) cuts.set(at, 1);
  }
  if (signature) {
    const novelty = visualNovelty(signature, 6);
    const median = quantile(novelty, 0.5);
    const mad = quantile(novelty.map((v) => Math.abs(v - median)), 0.5);
    const threshold = Math.max(0.05, median + 6 * 1.4826 * mad);
    for (let i = 3; i < steps - 3; i++) {
      if (novelty[i] < threshold) continue;
      if (novelty[i] >= novelty[i - 1] && novelty[i] >= novelty[i + 1]) {
        cuts.set(i, Math.max(cuts.get(i) ?? 0, Math.min(1, novelty[i] / (threshold * 2))));
      }
    }
  }

  // Activity changes: where the stream's long-run look (or loudness) changes
  // for good — react → game → another game → chatting. Chapters say this on
  // Twitch; Kick sends none, and a game switch is not a one-minute flash, so
  // it is found on windows of several minutes. These are hard edges: no
  // period spans two activities.
  // The preset can say how long a game has to last to count as its own
  // activity; by default it is the shortest long video.
  const activitySteps = Math.round((rules.minActivityMin ? rules.minActivityMin * 60 : options.minSec) / STEP);
  const activityEdges = signature || loud ? activityCuts(signature, loud, activitySteps) : [];
  for (const at of activityEdges) cuts.set(at, 1);
  const activityOf = (step: number) => {
    let k = 0;
    for (const e of [...options.chapters.map((c) => Math.round(c.start / STEP)), ...activityEdges].sort((x, y) => x - y)) if (step >= e) k = e;
    return k;
  };

  // --- The map of the live: opening > react > game > … > closing ------------
  const deadRuns: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < steps; i++) {
    if (!dead[i]) continue;
    let j = i;
    while (j < steps && dead[j]) j++;
    deadRuns.push({ start: i * STEP, end: Math.min(timeline.durationSec, j * STEP) });
    i = j;
  }
  const activities = mapActivities({
    durationSec: timeline.durationSec,
    edges: [...options.chapters.map((c) => c.start), ...activityEdges.map((e) => e * STEP)],
    dead: deadRuns,
    chapters: options.chapters,
    tags: options.tags,
  });
  // A period never spans two activities.
  for (const a of activities) {
    const at = Math.round(a.start / STEP);
    if (at > 0 && at < steps) cuts.set(at, 1);
  }
  const skipped = (start: number, end: number) => {
    const a = activityAt(activities, (start + end) / 2);
    if (!a) return false;
    return (
      (a.kind === 'opening' && rules.skipOpening !== false) ||
      (a.kind === 'closing' && rules.skipClosing !== false) ||
      (a.kind === 'break' && rules.skipBreaks !== false)
    );
  };

  // --- Periods: between boundaries, without the dead air ---------------------
  const raw: Array<{ a: number; b: number }> = [];
  let open = -1;
  for (let i = 0; i <= steps; i++) {
    const breakHere = i === steps || dead[i] || cuts.has(i);
    if (i < steps && !dead[i] && open < 0) open = i;
    if (breakHere && open >= 0 && i > open) {
      raw.push({ a: open, b: i });
      open = i < steps && !dead[i] ? i : -1;
    }
  }

  const minSteps = Math.round(options.minSec / STEP);
  const maxSteps = Math.round(options.maxSec / STEP);

  // Merge short pieces into the neighbour they look most like — unless a
  // chapter edge or dead air separates them, which means they really are
  // different things.
  const merged = mergeShort(raw, minSteps, signature, (a, b) => {
    for (let i = a.b; i <= b.a; i++) if ((cuts.get(i) ?? 0) >= 1 || dead[i]) return false;
    return true;
  });

  // Split what is still too long at its quietest point.
  const sized: Array<{ a: number; b: number }> = [];
  for (const p of merged) splitLong(p, maxSteps, minSteps, hype, sized);

  // --- Score -----------------------------------------------------------------
  const chatMedian = chat ? Math.max(0.05, quantile(chat, 0.5)) : 1;
  const reactMedian = reactions ? Math.max(0.02, quantile(reactions, 0.5)) : 1;
  const hypeThreshold = curve.sources.chat ? 1.4 : curve.sources.ai ? 1.8 : 2.2;

  const periods: Period[] = sized
    .filter((p) => p.b - p.a >= minSteps * 0.8 && !skipped(p.a * STEP, p.b * STEP))
    .map((p) => {
      const len = p.b - p.a;
      const reasons: string[] = [];
      const engagement = chat ? mean(chat, p.a, p.b) / chatMedian : 1;
      const reacting = reactions ? mean(reactions, p.a, p.b) / reactMedian : 1;
      // Peaks per ten minutes: how often something happened in it.
      let peaks = 0;
      for (let i = p.a + 1; i < p.b - 1; i++) {
        if (hype[i] >= hypeThreshold && hype[i] >= hype[i - 1] && hype[i] > hype[i + 1]) peaks++;
      }
      const density = peaks / Math.max(1, (len * STEP) / 600);
      const talking = loud ? fraction(loud, p.a, p.b, (v) => v > loudMedian - 6) : 0.7;
      const deadShare = fraction(dead.map(Number), p.a, p.b, (v) => v > 0);
      const lengthFit = bell(len * STEP, (options.minSec + options.maxSec) / 2, (options.maxSec - options.minSec) / 1.5);
      // Without chat, the voice carries the engagement: how often the
      // streamer gets loud against their own level in this stretch.
      const lively = loud ? fraction(loud, p.a, p.b, (v) => v > loudMedian + 4) : 0;

      if (engagement >= 1.3) reasons.push(`chat ${engagement.toFixed(1)}× its usual pace`);
      if (density >= 1.5) reasons.push(`${peaks} reaction peaks`);
      if (talking >= 0.75) reasons.push('streamer talking throughout');

      const score = chat
        ? 0.32 * sat(engagement - 0.8, 0.8) +
          0.2 * sat(reacting - 0.8, 0.8) +
          0.22 * sat(density, 1.5) +
          0.12 * talking +
          0.14 * lengthFit -
          0.4 * deadShare
        : 0.4 * sat(density, 1.2) + 0.2 * sat(lively, 0.15) + 0.2 * talking + 0.2 * lengthFit - 0.4 * deadShare;
      const mid = ((p.a + p.b) / 2) * STEP;
      const chapter = options.chapters.find((c) => mid >= c.start && mid < c.end);
      const act = activityAt(activities, mid);
      return {
        start: p.a * STEP,
        end: Math.min(timeline.durationSec, p.b * STEP),
        score: round(score, 3),
        label: chapter?.title ?? (act && act.kind !== 'other' ? act.name : null),
        reasons,
        activity: act ? Math.round(act.start / STEP) : activityOf(p.a),
      };
    })
    .sort((x, y) => y.score - x.score);

  // With chat, a stretch has to beat a fixed bar, not just its neighbours:
  // on a flat stream that leaves one or two, which is the honest answer.
  // Without chat the scores are only comparable to each other, so the bar
  // is relative. Either way, every activity gets its best stretch first —
  // a react, a Minecraft session and a CS2 match are three videos, not three
  // pieces of whichever one scored highest — then the rest fill by score.
  const best = periods[0]?.score ?? 0;
  const eligible = periods.filter((p, i) => i === 0 || (p.score >= (chat ? 0.45 : 0) && p.score >= best * (chat ? 0.6 : 0.45)));
  const chosen: typeof eligible = [];
  const perActivity = new Map<number, number>();
  const cap = rules.perActivity ?? Infinity;
  const take = (p: (typeof eligible)[number]) => {
    chosen.push(p);
    perActivity.set(p.activity, (perActivity.get(p.activity) ?? 0) + 1);
  };
  for (const p of eligible) {
    if (chosen.length >= options.target) break;
    if (!perActivity.has(p.activity)) take(p);
  }
  for (const p of eligible) {
    if (chosen.length >= options.target) break;
    if (!chosen.includes(p) && (perActivity.get(p.activity) ?? 0) < cap) take(p);
  }
  chosen.sort((x, y) => y.score - x.score);

  const moments: VodMoment[] = chosen.map((p, rank) => {
    const a = Math.floor(p.start / timeline.binSec);
    const b = Math.ceil(p.end / timeline.binSec);
    let peakBin = a;
    for (let i = a; i < Math.min(b, curve.hype.length); i++) if (curve.hype[i] > curve.hype[peakBin]) peakBin = i;
    const peak = peakBin * timeline.binSec;
    return {
      id: `p${rank + 1}`,
      peak,
      start: p.start,
      end: p.end,
      strength: round(Math.max(0, Math.min(1, p.score / Math.max(0.5, best))), 3),
      signals: {
        chatZ: round(meanOf(curve.chatZ, a, b), 2),
        reactionZ: round(meanOf(curve.reactZ, a, b), 2),
        audioZ: round(meanOf(curve.audioZ, a, b), 2),
        clipRequests: Math.round(sumOf(curve.clipRequests, a, b) / 10),
        consensus: round(meanOf(curve.consensus, a, b), 2),
        dominant: null,
      },
      chapter: p.label,
      label: p.label,
      chatSample: options.messages ? sampleChat(options.messages, peak + options.lagSec, 10) : [],
    };
  });

  return { moments, periods, boundaries: [...cuts.keys()].sort((x, y) => x - y).map((s) => s * STEP), activities };
}

// ---------------------------------------------------------------------------

function coarsen(series: number[], binSec: number, steps: number, reduce: 'mean' | 'max'): number[] {
  const per = Math.max(1, Math.round(STEP / binSec));
  const out = new Array<number>(steps).fill(0);
  for (let s = 0; s < steps; s++) {
    let acc = reduce === 'max' ? -Infinity : 0;
    let n = 0;
    for (let i = s * per; i < Math.min(series.length, (s + 1) * per); i++) {
      acc = reduce === 'max' ? Math.max(acc, series[i]) : acc + series[i];
      n++;
    }
    out[s] = n ? (reduce === 'max' ? acc : acc / n) : 0;
  }
  return out;
}

function coarseSignature(sig: number[][], binSec: number, steps: number): number[][] {
  const per = Math.max(1, Math.round(STEP / binSec));
  const out: number[][] = [];
  for (let s = 0; s < steps; s++) {
    const rows = sig.slice(s * per, Math.min(sig.length, (s + 1) * per));
    if (!rows.length) {
      out.push(out[out.length - 1] ?? []);
      continue;
    }
    const acc = new Array<number>(rows[0].length).fill(0);
    for (const r of rows) for (let k = 0; k < r.length; k++) acc[k] += r[k];
    out.push(acc.map((v) => v / rows.length));
  }
  return out;
}

/**
 * Where the stream changes activity, as step indices.
 *
 * Compares the mean look (and median loudness) of the several minutes
 * before each point with the several minutes after; a lasting change scores
 * high, a flash (a cutscene, a menu) does not, because it barely moves a
 * five-minute mean. Peaks well above the stream's usual level of change,
 * at least half a minimum period apart, are the edges.
 */
export function activityCuts(sig: number[][] | null, loud: number[] | null, minSteps: number): number[] {
  const n = sig?.length ?? loud?.length ?? 0;
  const w = Math.max(12, Math.min(30, Math.floor(minSteps / 2)));
  if (n < 4 * w) return [];
  const score = new Array<number>(n).fill(0);
  const dims = sig?.[0]?.length ?? 0;
  for (let i = w; i < n - w; i++) {
    let v = 0;
    if (sig && dims) {
      const before = new Array<number>(dims).fill(0);
      const after = new Array<number>(dims).fill(0);
      for (let j = i - w; j < i; j++) for (let k = 0; k < dims; k++) before[k] += sig[j][k] / w;
      for (let j = i; j < i + w; j++) for (let k = 0; k < dims; k++) after[k] += sig[j][k] / w;
      v += signatureDistance(before, after);
    }
    if (loud) {
      const shift = Math.abs(quantile(loud.slice(i - w, i), 0.5) - quantile(loud.slice(i, i + w), 0.5));
      // 6 dB of lasting change counts like a clearly different picture.
      v += Math.max(0, shift - 2) / 6 * 0.04;
    }
    score[i] = v;
  }
  const inner = score.slice(w, n - w);
  const median = quantile(inner, 0.5);
  const mad = quantile(inner.map((x) => Math.abs(x - median)), 0.5);
  const threshold = Math.max(0.025, median + 4 * 1.4826 * mad);
  const gap = Math.max(w, Math.floor(minSteps / 2));
  const candidates: number[] = [];
  for (let i = w; i < n - w; i++) {
    if (score[i] < threshold) continue;
    let top = true;
    for (let j = Math.max(w, i - Math.floor(w / 2)); j <= Math.min(n - w - 1, i + Math.floor(w / 2)); j++) {
      if (score[j] > score[i] || (score[j] === score[i] && j < i)) {
        top = false;
        break;
      }
    }
    if (top) candidates.push(i);
  }
  candidates.sort((a, b) => score[b] - score[a]);
  const chosen: number[] = [];
  for (const c of candidates) if (chosen.every((x) => Math.abs(x - c) >= gap)) chosen.push(c);
  return chosen.sort((a, b) => a - b);
}

/** Distance between the mean look of the last `w` steps and the next `w`. */
export function visualNovelty(sig: number[][], w: number): number[] {
  const n = sig.length;
  const out = new Array<number>(n).fill(0);
  const dims = sig[0]?.length ?? 0;
  if (!dims) return out;
  for (let i = w; i < n - w; i++) {
    const before = new Array<number>(dims).fill(0);
    const after = new Array<number>(dims).fill(0);
    for (let j = i - w; j < i; j++) for (let k = 0; k < dims; k++) before[k] += sig[j][k] / w;
    for (let j = i; j < i + w; j++) for (let k = 0; k < dims; k++) after[k] += sig[j][k] / w;
    out[i] = signatureDistance(before, after);
  }
  return out;
}

/** Fill gaps shorter than `min` inside runs, and drop runs shorter than `min`. */
function smoothRuns(flags: boolean[], min: number) {
  let i = 0;
  while (i < flags.length) {
    if (!flags[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < flags.length && flags[j]) j++;
    if (j - i < min) for (let k = i; k < j; k++) flags[k] = false;
    i = j;
  }
}

function mergeShort(
  parts: Array<{ a: number; b: number }>,
  minSteps: number,
  signature: number[][] | null,
  mayJoin: (left: { a: number; b: number }, right: { a: number; b: number }) => boolean,
): Array<{ a: number; b: number }> {
  const list = parts.map((p) => ({ ...p }));
  const look = (p: { a: number; b: number }) => {
    if (!signature) return null;
    const rows = signature.slice(p.a, p.b);
    const dims = rows[0]?.length ?? 0;
    const acc = new Array<number>(dims).fill(0);
    for (const r of rows) for (let k = 0; k < dims; k++) acc[k] += r[k] / rows.length;
    return acc;
  };
  // A short piece with nothing it may join is not a period of its own; it is
  // left alone here and dropped by the length filter later.
  const isolated = new Set<{ a: number; b: number }>();
  for (let guard = 0; guard < 10_000; guard++) {
    const i = list.findIndex((p) => p.b - p.a < minSteps && !isolated.has(p));
    if (i < 0) break;
    const p = list[i];
    const left = i > 0 && list[i - 1].b >= p.a - 1 && mayJoin(list[i - 1], p) ? list[i - 1] : null;
    const right = i < list.length - 1 && list[i + 1].a <= p.b + 1 && mayJoin(p, list[i + 1]) ? list[i + 1] : null;
    if (!left && !right) {
      isolated.add(p);
      continue;
    }
    let target = left ?? right!;
    if (left && right && signature) {
      const me = look(p)!;
      target = signatureDistance(me, look(left)!) <= signatureDistance(me, look(right)!) ? left : right;
    } else if (left && right) {
      target = left.b - left.a <= right.b - right.a ? left : right;
    }
    target.a = Math.min(target.a, p.a);
    target.b = Math.max(target.b, p.b);
    isolated.delete(target);
    list.splice(i, 1);
  }
  return list.map(({ a, b }) => ({ a, b }));
}

function splitLong(
  p: { a: number; b: number },
  maxSteps: number,
  minSteps: number,
  activity: number[],
  out: Array<{ a: number; b: number }>,
) {
  if (p.b - p.a <= maxSteps) {
    out.push(p);
    return;
  }
  // The quietest minute that leaves both halves long enough.
  let at = -1;
  let low = Infinity;
  for (let i = p.a + minSteps; i <= p.b - minSteps; i++) {
    const v = mean(activity, i - 3, i + 3);
    if (v < low) {
      low = v;
      at = i;
    }
  }
  if (at < 0) {
    out.push({ a: p.a, b: p.a + maxSteps });
    return;
  }
  splitLong({ a: p.a, b: at }, maxSteps, minSteps, activity, out);
  splitLong({ a: at, b: p.b }, maxSteps, minSteps, activity, out);
}

function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];
}
function mean(series: number[], a: number, b: number): number {
  let s = 0;
  let n = 0;
  for (let i = Math.max(0, a); i < Math.min(series.length, b); i++) {
    s += series[i];
    n++;
  }
  return n ? s / n : 0;
}
const meanOf = (series: number[] | null, a: number, b: number) => (series ? mean(series, a, b) : 0);
function sumOf(series: number[] | null, a: number, b: number): number {
  if (!series) return 0;
  let s = 0;
  for (let i = Math.max(0, a); i < Math.min(series.length, b); i++) s += series[i];
  return s;
}
function fraction(series: number[], a: number, b: number, test: (v: number) => boolean): number {
  let hit = 0;
  let n = 0;
  for (let i = Math.max(0, a); i < Math.min(series.length, b); i++) {
    if (test(series[i])) hit++;
    n++;
  }
  return n ? hit / n : 0;
}
const sat = (v: number, k: number) => (v <= 0 ? 0 : 1 - Math.exp(-v / k));
const bell = (x: number, mu: number, sigma: number) => Math.exp(-((x - mu) ** 2) / (2 * sigma * sigma));
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
