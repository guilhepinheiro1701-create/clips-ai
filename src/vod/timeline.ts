/**
 * The whole VOD as per-second series, and the statistics the stream
 * algorithm reads them with.
 *
 * Every signal is judged against the stream's *own* recent normal: a chat
 * of 40 messages a second is quiet for a big streamer and a riot for a small
 * one, and the same channel's chat doubles as viewers arrive over an evening.
 * So the baseline is a rolling median over the surrounding minutes, the
 * spread a rolling MAD, and every series becomes a robust z-score: "how
 * unusual is this second, here, for this stream".
 */
import { REACTION_KINDS, type ChatMessage, type ReactionKind, type ViewerClip, type VodTimeline } from './types';
import { classifyMessage, isExcitedMessage, isNoiseMessage, messageGist } from './reactions';
import { signatureDistance } from './scan';

export interface TimelineInput {
  durationSec: number;
  binSec?: number;
  messages: ChatMessage[] | null;
  /** dB per bin from `measureLoudness`, at the same binSec. */
  loudness: number[] | null;
  /** Keyframe signatures from `measureVisual`. */
  visual: { stepSec: number; frames: Uint8Array[] } | null;
  /** Clips viewers made, on the VOD clock. */
  viewerClips?: ViewerClip[] | null;
  /** The voice thermometers from `measureAudio`, per bin. */
  audio?: { bright: number[]; bursts: number[]; voiced: number[] } | null;
  /** The AI watch, per bin (0-1), from `watchSeries`. */
  watch?: number[] | null;
  /** Facecam movement from `measureCamMotion`, one value per step. */
  cam?: { stepSec: number; values: number[] } | null;
}

export function buildTimeline(input: TimelineInput): VodTimeline {
  const binSec = input.binSec ?? 1;
  const n = Math.max(1, Math.ceil(input.durationSec / binSec));

  let chat: number[] | null = null;
  let chatters: number[] | null = null;
  let reactions: Record<ReactionKind, number[]> | null = null;
  let consensus: number[] | null = null;
  let noise: number[] | null = null;
  let excited: number[] | null = null;

  if (input.messages) {
    chat = new Array(n).fill(0);
    chatters = new Array(n).fill(0);
    consensus = new Array(n).fill(0);
    noise = new Array(n).fill(0);
    excited = new Array(n).fill(0);
    reactions = Object.fromEntries(REACTION_KINDS.map((k) => [k, new Array(n).fill(0)])) as Record<ReactionKind, number[]>;
    const users: Array<Set<string>> = Array.from({ length: n }, () => new Set());
    const gists: Array<Map<string, number>> = Array.from({ length: n }, () => new Map());

    for (const m of input.messages) {
      const i = Math.floor(m.t / binSec);
      if (i < 0 || i >= n) continue;
      // Alerts, raids and commands are counted apart, never as the crowd.
      if (isNoiseMessage(m.text)) {
        noise[i]++;
        continue;
      }
      chat[i]++;
      users[i].add(m.user);
      const kinds = classifyMessage(m.text);
      for (const kind of kinds) reactions[kind][i]++;
      if (!kinds.size && isExcitedMessage(m.text)) excited[i]++;
      const gist = messageGist(m.text);
      if (gist) gists[i].set(gist, (gists[i].get(gist) ?? 0) + 1);
    }
    for (let i = 0; i < n; i++) {
      chatters[i] = users[i].size;
      let top = 0;
      for (const c of gists[i].values()) top = Math.max(top, c);
      // One person repeating themselves is not a crowd agreeing.
      consensus[i] = chat[i] >= 3 ? top / chat[i] : 0;
    }
  }

  let loudness: number[] | null = null;
  if (input.loudness?.length) {
    loudness = new Array(n).fill(-100);
    for (let i = 0; i < n && i < input.loudness.length; i++) loudness[i] = input.loudness[i];
  }

  let motion: number[] | null = null;
  let signature: number[][] | null = null;
  if (input.visual?.frames.length) {
    const { stepSec, frames } = input.visual;
    motion = new Array(n).fill(0);
    signature = new Array(n);
    for (let i = 0; i < n; i++) {
      const f = Math.min(frames.length - 1, Math.floor((i * binSec) / stepSec));
      signature[i] = Array.from(frames[f]);
      motion[i] = f > 0 ? signatureDistance(frames[f], frames[f - 1]) : 0;
    }
  }

  let viewerClips: number[] | null = null;
  if (input.viewerClips?.length) {
    viewerClips = new Array(n).fill(0);
    for (const c of input.viewerClips) {
      // A popular clip says more than an unwatched one, but a thousand views
      // should not drown out ten clips of the same moment.
      const weight = Math.log2(2 + Math.max(0, c.views));
      for (let i = Math.max(0, Math.floor(c.start / binSec)); i < Math.min(n, Math.ceil(c.end / binSec)); i++) viewerClips[i] += weight;
    }
  }

  const fit = (series: number[] | null | undefined, empty: number): number[] | null => {
    if (!series?.length) return null;
    const out = new Array<number>(n).fill(empty);
    for (let i = 0; i < n && i < series.length; i++) out[i] = series[i];
    return out;
  };

  return {
    binSec, durationSec: input.durationSec, chat, chatters, reactions, consensus, noise, excited, viewerClips,
    loudness, motion, signature,
    bright: fit(input.audio?.bright, -40),
    bursts: fit(input.audio?.bursts, 0),
    voiced: fit(input.audio?.voiced, 0),
    watch: fit(input.watch, 0),
    cam: input.cam?.values.length
      ? Array.from({ length: n }, (_, i) => input.cam!.values[Math.min(input.cam!.values.length - 1, Math.floor((i * binSec) / input.cam!.stepSec))] ?? 0)
      : null,
  };
}

// ---------------------------------------------------------------------------
// Robust statistics
// ---------------------------------------------------------------------------

/** Centred moving average, radius in bins. */
export function smooth(series: ArrayLike<number>, radius: number): number[] {
  const n = series.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + series[i];
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - radius);
    const b = Math.min(n, i + radius + 1);
    out[i] = (prefix[b] - prefix[a]) / (b - a);
  }
  return out;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Rolling median and MAD over ±radius bins.
 *
 * Exact per bin would be eight hours × ten minutes of sorting. The baseline
 * moves over minutes, not seconds, so it is computed on a coarse grid and
 * interpolated between grid points.
 */
export function rollingBaseline(series: ArrayLike<number>, radius: number): { median: number[]; mad: number[] } {
  const n = series.length;
  const step = Math.max(1, Math.floor(radius / 6));
  const gridMed: number[] = [];
  const gridMad: number[] = [];
  const gridAt: number[] = [];
  for (let c = 0; c < n; c += step) {
    const window: number[] = [];
    for (let j = Math.max(0, c - radius); j < Math.min(n, c + radius + 1); j++) window.push(series[j]);
    const med = median(window);
    gridMed.push(med);
    gridMad.push(median(window.map((v) => Math.abs(v - med))));
    gridAt.push(c);
  }
  const med = new Array<number>(n);
  const mad = new Array<number>(n);
  for (let i = 0, g = 0; i < n; i++) {
    while (g < gridAt.length - 2 && gridAt[g + 1] <= i) g++;
    const g1 = Math.min(g + 1, gridAt.length - 1);
    const span = gridAt[g1] - gridAt[g];
    const f = span > 0 ? Math.min(1, Math.max(0, (i - gridAt[g]) / span)) : 0;
    med[i] = gridMed[g] + (gridMed[g1] - gridMed[g]) * f;
    mad[i] = gridMad[g] + (gridMad[g1] - gridMad[g]) * f;
  }
  return { median: med, mad };
}

/**
 * (x − rolling median) / rolling spread.
 *
 * `floor` keeps a near-silent baseline (a quiet chat with a MAD of zero) from
 * turning three messages into a z of fifty.
 */
export function robustZ(series: ArrayLike<number>, radius: number, floor: number): number[] {
  const { median: med, mad } = rollingBaseline(series, radius);
  const out = new Array<number>(series.length);
  for (let i = 0; i < series.length; i++) {
    const spread = Math.max(floor, 1.4826 * mad[i]);
    out[i] = (series[i] - med[i]) / spread;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Chat delay
// ---------------------------------------------------------------------------

export interface LagEstimate {
  lagSec: number;
  measured: boolean;
  /** Correlation at the chosen lag, and how far it stands above the rest. */
  strength: number;
}

/** What chat's delay is assumed to be when it cannot be measured. */
export const DEFAULT_LAG_SEC = 7;

/**
 * How many seconds chat trails the stream.
 *
 * Viewers see the broadcast a few seconds late, then read, react and type —
 * so a chat spike sits several seconds after the moment that caused it
 * (LIGHTOR, the standard paper on this, saw about 20 s in its data). The
 * delay differs per streamer and per platform, so it is measured: the
 * streamer's loud moments are correlated against chat surges at every delay
 * from 0 to 30 s, and the delay where they line up best wins. A weak or flat
 * correlation is not trusted and the default is used instead.
 */
export function estimateChatLag(audioZ: number[] | null, chatZ: number[] | null, binSec = 1): LagEstimate {
  const fallback = { lagSec: DEFAULT_LAG_SEC, measured: false, strength: 0 };
  if (!audioZ || !chatZ) return fallback;
  const n = Math.min(audioZ.length, chatZ.length);
  if (n * binSec < 20 * 60) return fallback; // too short to say

  // Only the excess counts: below-normal stretches would otherwise correlate
  // just as well as the moments we care about.
  const a = audioZ.slice(0, n).map((v) => Math.max(0, Math.min(6, v)));
  const c = smooth(chatZ.slice(0, n).map((v) => Math.max(0, Math.min(8, v))), 1);
  const maxLag = Math.round(30 / binSec);
  const scores: number[] = [];
  for (let lag = 0; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < n; i++) sum += a[i] * c[i + lag];
    scores.push(sum / (n - lag));
  }
  let top = 0;
  for (let lag = 1; lag < scores.length; lag++) if (scores[lag] > scores[top]) top = lag;
  // A reaction outlasts the moment that caused it, so the correlation is a
  // plateau, not a spike: every delay that lines the moment up with *some*
  // part of the reaction scores about the same. The delay wanted is where the
  // reaction starts — the near edge of the plateau, not wherever noise put
  // the maximum.
  let best = top;
  while (best > 0 && scores[best - 1] >= scores[top] * 0.9) best--;
  const mean = scores.reduce((s, v) => s + v, 0) / scores.length;
  const strength = mean > 0 ? scores[top] / mean : 0;
  // A clear bump, not a flat line with a wobble on top.
  if (!(scores[top] > 0) || strength < 1.25) return { ...fallback, strength };
  return { lagSec: best * binSec, measured: true, strength };
}
