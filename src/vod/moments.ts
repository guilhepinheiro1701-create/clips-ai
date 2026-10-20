/**
 * Finding Shorts in a broadcast.
 *
 * A stream is not a video someone edited. Hours of it are the streamer
 * playing quietly, reading chat, waiting in a lobby; the moments worth a
 * clip are short and the audience flags them as they happen. So where the
 * video algorithm reads the transcript for well-formed thoughts, this one
 * listens to the crowd first:
 *
 *   1. **Chat surge** — messages and distinct chatters per second, against
 *      this stream's own rolling normal (robust z-scores, see timeline.ts).
 *   2. **What chat says** — laughter, hype, shock, "CLIP IT"; one person
 *      spamming does not count, a room typing the same emote counts double.
 *   3. **The streamer's voice** — loudness against their own normal; a
 *      shout or a scream is a moment even when chat is slow.
 *
 * Chat trails the stream by several seconds, so its series are shifted back
 * by the measured delay before being combined with the audio. Peaks of the
 * combined "hype" curve are the moments; each becomes a clip window that
 * includes the setup before the peak and the reaction after it.
 *
 * Everything here works without chat (audio only) and without audio (chat
 * only), just less well — and the job log says which it had.
 */
import { REACTION_KINDS, type ChatMessage, type ReactionKind, type ViewerClip, type VodChapter, type VodMoment, type VodTimeline } from './types';
import { CHAT_BOTS, REACTION_WEIGHTS, messageGist } from './reactions';
import { watchAt, type WatchFrame } from './watch';
import { robustZ, smooth } from './timeline';
import { chapterAt, isTalkCategory } from './probe';

export interface ShortsOptions {
  /** Clip length bounds, seconds. */
  minSec: number;
  maxSec: number;
  /** How many clips the user wants in the end. */
  target: number;
  /** Chat delay, seconds. */
  lagSec: number;
  chapters: VodChapter[];
  messages: ChatMessage[] | null;
  viewerClips?: ViewerClip[];
  /** What the AI saw when it watched the stream (vod/watch.ts). */
  watch?: { frames: WatchFrame[]; stepSec: number } | null;
}

/** The baseline window: five minutes either side. */
const BASELINE_RADIUS_SEC = 300;

export interface HypeCurve {
  /** Combined score per bin, at event time (chat already shifted back). */
  hype: number[];
  chatZ: number[] | null;
  reactZ: number[] | null;
  audioZ: number[] | null;
  /** Typed shouting (capitals, "!!!") beyond the stream's normal. */
  excitedZ: number[] | null;
  /** Sudden loudness: louder than the few seconds just before. */
  onsetZ: number[] | null;
  /** How much more the picture changes than usual. */
  motionZ: number[] | null;
  /** Share of chat that was alerts, bits, raids or commands. */
  noiseShare: number[] | null;
  /** Viewer-made clips covering the bin, weighted by views. */
  viewerClips: number[] | null;
  /** "CLIP IT" messages in the following ten seconds, per bin (event time). */
  clipRequests: number[] | null;
  consensus: number[] | null;
  /** The voice: how bright (screams) and how pulsing (laughter, cheering) against its normal. */
  brightZ: number[] | null;
  burstZ: number[] | null;
  /** The AI watching the stream: how much a clipper would stop here, 0-1. */
  watch: number[] | null;
  /** The streamer moving on their facecam, against their normal. */
  camZ?: number[] | null;
  /**
   * What each thermometer contributed to the verdict per bin, before the
   * agreement bonus — the "why" behind every point of the line.
   */
  channels: Record<Channel, number[]>;
  /** Which signals there were. */
  sources: { chat: boolean; audio: boolean; motion: boolean; viewerClips: boolean; voice: boolean; ai: boolean; cam?: boolean };
}

export const CHANNELS = ['crowd', 'voice', 'screen', 'ai', 'viewers'] as const;
export type Channel = (typeof CHANNELS)[number];

/**
 * How much each signal counts, by what is on stream. In a game the
 * streamer's voice and the picture carry a lot (a clutch is loud and busy);
 * in Just Chatting nothing moves and the room is the signal.
 */
const WEIGHTS = {
  game: { chat: 0.34, react: 0.28, excited: 0.06, audio: 0.17, onset: 0.08, motion: 0.07 },
  talk: { chat: 0.4, react: 0.35, excited: 0.1, audio: 0.1, onset: 0.05, motion: 0 },
  gameNoChat: { audio: 0.55, onset: 0.25, motion: 0.2 },
  talkNoChat: { audio: 0.7, onset: 0.3, motion: 0 },
};

/**
 * Per-bin z-scores of every signal, and the weighted blend of them at event
 * time. Chat-derived series are shifted back by the chat delay; audio,
 * picture and viewer clips already sit on the stream's own clock.
 */
export function hypeCurve(timeline: VodTimeline, lagSec: number, chapters: VodChapter[] = []): HypeCurve {
  const bin = timeline.binSec;
  const n = Math.max(1, Math.ceil(timeline.durationSec / bin));
  const radius = Math.round(BASELINE_RADIUS_SEC / bin);
  const lag = Math.round(lagSec / bin);
  const shift = (series: number[]) => series.map((_, i) => series[Math.min(series.length - 1, i + lag)] ?? 0);

  let chatZ: number[] | null = null;
  let reactZ: number[] | null = null;
  let excitedZ: number[] | null = null;
  let noiseShare: number[] | null = null;
  let clipRequests: number[] | null = null;
  let consensus: number[] | null = null;

  if (timeline.chat && timeline.chatters && timeline.reactions) {
    // Five-second windows: chat is bursty, and one second of it is noise.
    const msgRate = smooth(timeline.chat, 2);
    const peopleRate = smooth(timeline.chatters, 2);
    const baseRate = median(msgRate);
    const floor = Math.max(0.6, baseRate * 0.35);
    const zMsg = robustZ(msgRate, radius, floor);
    const zPeople = robustZ(peopleRate, radius, Math.max(0.5, median(peopleRate) * 0.35));
    // Distinct chatters weigh more than raw messages: ten people typing once
    // is a reaction, one person typing ten times is not.
    chatZ = shift(zMsg.map((v, i) => 0.4 * v + 0.6 * zPeople[i]));

    const reactionScore = new Array<number>(n).fill(0);
    for (const kind of REACTION_KINDS) {
      const series = timeline.reactions[kind];
      for (let i = 0; i < n; i++) reactionScore[i] += REACTION_WEIGHTS[kind] * (series[i] ?? 0);
    }
    const reactRate = smooth(reactionScore, 2);
    reactZ = shift(robustZ(reactRate, radius, Math.max(0.5, median(reactRate) * 0.35)));

    if (timeline.excited) {
      const rate = smooth(timeline.excited, 2);
      excitedZ = shift(robustZ(rate, radius, Math.max(0.4, median(rate) * 0.35)));
    }
    if (timeline.noise) {
      const noise = smooth(timeline.noise, 3);
      const all = smooth(timeline.chat.map((c, i) => c + (timeline.noise![i] ?? 0)), 3);
      noiseShare = shift(noise.map((v, i) => (all[i] > 0 ? v / all[i] : 0)));
    }

    const clips = timeline.reactions.clip;
    clipRequests = shift(clips.map((_, i) => sumRange(clips, i, i + Math.round(10 / bin))));
    consensus = shift(smooth(timeline.consensus ?? new Array(n).fill(0), 2));
  }

  let audioZ: number[] | null = null;
  let onsetZ: number[] | null = null;
  if (timeline.loudness) {
    // dB is already logarithmic; a two-second window keeps one clap from
    // reading as a moment. The 2.5 dB floor: below that nobody hears a change.
    const loud = smooth(timeline.loudness, 1);
    audioZ = robustZ(loud, radius, 2.5);
    // A shout out of a quiet patch is a moment even when the streamer is a
    // loud one overall: compare with the few seconds just before.
    const back = Math.max(2, Math.round(3 / bin));
    const span = Math.max(2, Math.round(5 / bin));
    const onset = loud.map((v, i) => {
      const from = Math.max(0, i - back - span);
      const to = Math.max(from + 1, i - back);
      let sum = 0;
      for (let j = from; j < to; j++) sum += loud[j];
      return Math.max(0, v - sum / (to - from));
    });
    onsetZ = robustZ(onset, radius, 2);
  }

  let motionZ: number[] | null = null;
  if (timeline.motion && timeline.motion.some((m) => m > 0)) {
    motionZ = robustZ(smooth(timeline.motion, 1), radius, 0.01);
  }

  // The voice, beyond loudness: brighter than usual (a scream) and pulsing
  // like laughter or cheering. Only counted while the streamer is actually
  // louder than usual, so a bright game soundtrack does not read as a shout.
  let brightZ: number[] | null = null;
  let burstZ: number[] | null = null;
  if (timeline.bright?.length && timeline.loudness) brightZ = robustZ(smooth(timeline.bright, 1), radius, 1.5);
  if (timeline.bursts?.length && timeline.loudness) burstZ = robustZ(smooth(timeline.bursts, 1), radius, 0.05);
  const watch = timeline.watch?.some((v) => v > 0) ? timeline.watch : null;
  // The facecam: the streamer jumping up, leaning into the camera, hands on
  // the head. Their body reacts before chat does and when they say nothing.
  const camZ = timeline.cam?.some((v) => v > 0) ? robustZ(smooth(timeline.cam, 1), radius, 0.01) : null;

  const viewerClips = timeline.viewerClips;
  const talkAt = chapterKinds(chapters, n, bin);

  // --- The fusion ("the verdict line") -----------------------------------
  // Each thermometer feeds one channel: the crowd (chat), the voice, the
  // screen, the AI watching, the viewers who clipped it. A channel that is
  // missing hands its weight to the ones that are there. Where several
  // channels rise at once the line is boosted — a laugh that chat also
  // laughs at, and the AI also flags, is more certainly a moment than any
  // one of them alone.
  const hype = new Array<number>(n).fill(0);
  const channels: Record<Channel, number[]> = {
    crowd: new Array<number>(n).fill(0),
    voice: new Array<number>(n).fill(0),
    screen: new Array<number>(n).fill(0),
    ai: new Array<number>(n).fill(0),
    viewers: new Array<number>(n).fill(0),
  };
  for (let i = 0; i < n; i++) {
    const c = chatZ ? clamp(chatZ[i], 0, 8) : 0;
    const r = reactZ ? clamp(reactZ[i], 0, 8) : 0;
    const x = excitedZ ? clamp(excitedZ[i], 0, 6) : 0;
    const a = audioZ ? clamp(audioZ[i], 0, 6) : 0;
    const o = onsetZ ? clamp(onsetZ[i], 0, 6) : 0;
    const m = motionZ ? clamp(motionZ[i], 0, 6) : 0;
    const talk = talkAt[i];
    let crowd = 0;
    let voice = 0;
    let screen = 0;
    if (chatZ) {
      const w = talk ? WEIGHTS.talk : WEIGHTS.game;
      // Without a signal its weight goes to the chat, not to nothing.
      const missing = (audioZ ? 0 : w.audio + w.onset) + (motionZ ? 0 : w.motion);
      crowd = (w.chat + missing * 0.6) * c + (w.react + missing * 0.4) * r + w.excited * x;
      crowd += Math.min(3, clipRequests![i]) * 0.6 + clamp((consensus![i] - 0.2) * 2.5, 0, 1) * 0.6;
      voice = w.audio * a + w.onset * o;
      screen = w.motion * m;
    } else {
      const w = talk ? WEIGHTS.talkNoChat : WEIGHTS.gameNoChat;
      const missing = motionZ ? 0 : w.motion;
      voice = (w.audio + missing * 0.6) * a + (w.onset + missing * 0.4) * o;
      screen = w.motion * m;
    }
    // Screams and laughter, while the streamer is louder than usual.
    const raised = Math.max(a, o) >= 0.5 ? 1 : 0;
    const extra = chatZ ? 1 : 1.6;
    if (brightZ) voice += raised * extra * 0.12 * clamp(brightZ[i], 0, 6);
    if (burstZ) voice += raised * extra * 0.16 * clamp(burstZ[i], 0, 6);
    // Moving on camera counts in full with a raised voice; alone (someone
    // walking around an IRL stream) at a third.
    const cam = camZ ? clamp(camZ[i], 0, 6) : 0;
    if (camZ) voice += (raised ? 1 : 0.35) * extra * 0.12 * cam;
    // The AI's eye: its 0-10 rating is calibrated by its instructions, so it
    // is read absolutely — 5 is "maybe", 8 is "stop here".
    const ai = watch ? (chatZ ? 0.45 : 0.8) * clamp((watch[i] - 0.45) / 0.12, 0, 4.5) : 0;
    // Viewers clipping it is the plainest evidence there is.
    const viewers = viewerClips ? Math.min(2.5, viewerClips[i] * 0.5) : 0;

    const agreeing =
      (Math.max(c, r) >= 2 ? 1 : 0) +
      (Math.max(a, o, brightZ ? brightZ[i] : 0, burstZ ? burstZ[i] : 0, raised ? cam : 0) >= 2 ? 1 : 0) +
      (m >= 2.5 ? 1 : 0) +
      (watch && watch[i] >= 0.7 ? 1 : 0) +
      (viewers > 0 ? 1 : 0);
    let v = (crowd + voice + screen + ai + viewers) * (1 + 0.15 * Math.max(0, agreeing - 1));
    // A wall of sub thank-yous or raid emotes is not a reaction to content.
    if (noiseShare) v *= 1 - 0.75 * clamp((noiseShare[i] - 0.15) / 0.5, 0, 1);
    hype[i] = v;
    channels.crowd[i] = crowd;
    channels.voice[i] = voice;
    channels.screen[i] = screen;
    channels.ai[i] = ai;
    channels.viewers[i] = viewers;
  }

  return {
    hype: smooth(hype, Math.max(1, Math.round(2 / bin))),
    chatZ,
    reactZ,
    audioZ,
    excitedZ,
    onsetZ,
    motionZ,
    noiseShare,
    viewerClips,
    clipRequests,
    consensus,
    brightZ,
    burstZ,
    watch,
    camZ,
    channels,
    sources: {
      chat: Boolean(chatZ),
      audio: Boolean(audioZ),
      motion: Boolean(motionZ),
      viewerClips: Boolean(viewerClips),
      voice: Boolean(brightZ || burstZ),
      ai: Boolean(watch),
      cam: Boolean(camZ),
    },
  };
}

/** Per bin: is the stream in a talking category (Just Chatting, IRL, ...)? */
function chapterKinds(chapters: VodChapter[], n: number, bin: number): boolean[] {
  const out = new Array<boolean>(n).fill(false);
  for (const c of chapters) {
    if (!isTalkCategory(c.title)) continue;
    for (let i = Math.max(0, Math.floor(c.start / bin)); i < Math.min(n, Math.ceil(c.end / bin)); i++) out[i] = true;
  }
  return out;
}

/** "auto" for a VOD: a couple of Shorts an hour, within reason. */
export function autoShortsCount(durationSec: number): number {
  return Math.max(3, Math.min(15, Math.round((durationSec / 3600) * 2.5)));
}

/**
 * The moments, strongest first. Returns more than `target`: the transcript
 * and the AI get the final say on which become clips, so they need a few to
 * throw away.
 */
export function findShortsMoments(timeline: VodTimeline, options: ShortsOptions): { moments: VodMoment[]; curve: HypeCurve } {
  const bin = timeline.binSec;
  const curve = hypeCurve(timeline, options.lagSec, options.chapters);
  const { hype } = curve;
  const n = hype.length;
  const want = Math.ceil(options.target * 1.6) + 1;

  // Without chat the only signal is loudness, whose z is on a different scale.
  // With chat (or the AI watching) the line is steadier than the voice alone,
  // so a lower bar still means "unusual".
  const threshold = curve.sources.chat ? 1.4 : curve.sources.ai ? 1.8 : 2.2;
  const minGap = Math.round((options.maxSec + 15) / bin);
  // The first and last minutes are "starting soon" and "raid out": chat goes
  // wild for reasons that have nothing to do with content.
  const edge = Math.round(90 / bin);

  const peaks: number[] = [];
  for (let i = edge; i < n - edge; i++) {
    if (hype[i] < threshold) continue;
    if (hype[i] >= (hype[i - 1] ?? 0) && hype[i] > (hype[i + 1] ?? 0)) peaks.push(i);
  }
  peaks.sort((a, b) => hype[b] - hype[a]);

  const chosen: number[] = [];
  for (const p of peaks) {
    if (chosen.every((q) => Math.abs(q - p) >= minGap)) chosen.push(p);
    if (chosen.length >= want) break;
  }

  // Each thermometer also nominates its own best moments. Ranked only by
  // the blended line, a loud chat (a raid, a sub train, a giveaway) fills
  // every slot, and a moment carried by the streamer's voice or by what is
  // on screen — the AI watching — never reaches the judge at all. The
  // judge decides; it just has to see them.
  // Capped: every nominee is more of the stream to download and transcribe.
  for (const extra of channelChampions(curve, {
    edge,
    minGap,
    threshold,
    chosen,
    perChannel: Math.max(1, Math.ceil(options.target * 0.15)),
    maxTotal: Math.max(2, Math.ceil(options.target * 0.5)),
  })) {
    chosen.push(extra);
  }

  const strongest = chosen.length ? hype[chosen[0]] : 1;
  const moments = chosen.map((top, rank): VodMoment => {
    // Scores and signals are read at the top of the curve; the clip is built
    // around the moment itself, which is where the anchor puts it.
    const p = anchorPeak(curve, top, bin);
    const peakSec = p * bin;
    const { start, end } = momentWindow(hype, p, bin, options, timeline.durationSec);
    const chapter = chapterAt(options.chapters, peakSec);
    return {
      id: `m${rank + 1}`,
      peak: round(peakSec),
      start: round(start),
      end: round(end),
      // Relative to the best of this VOD, softened so a stream with one huge
      // moment does not make every other one look worthless.
      strength: round(Math.min(1, Math.sqrt(hype[top] / Math.max(strongest, threshold))), 3),
      signals: {
        chatZ: round(curve.chatZ?.[p] ?? 0, 2),
        reactionZ: round(curve.reactZ?.[p] ?? 0, 2),
        audioZ: round(curve.audioZ?.[p] ?? 0, 2),
        clipRequests: Math.round(curve.clipRequests?.[p] ?? 0),
        consensus: round(curve.consensus?.[p] ?? 0, 2),
        dominant: dominantReaction(timeline, p + Math.round(options.lagSec / bin), bin),
        ...clipStats(options.viewerClips ?? [], start, end),
        motionZ: round(peakAround(curve.motionZ, p, Math.round(4 / bin)), 2),
        onsetZ: round(peakAround(curve.onsetZ, p, Math.round(4 / bin)), 2),
        noiseShare: round(curve.noiseShare?.[p] ?? 0, 2),
        excitedShare: round(shareAround(timeline.excited, timeline.chat, p + Math.round(options.lagSec / bin), bin), 2),
        sustainSec: round(sustainAfter(hype, top, threshold * 0.6, bin), 1),
        brightZ: round(peakAround(curve.brightZ, p, Math.round(4 / bin)), 2),
        burstZ: round(peakAround(curve.burstZ, p, Math.round(4 / bin)), 2),
        ...(curve.camZ ? { camZ: round(peakAround(curve.camZ, p, Math.round(4 / bin)), 2) } : {}),
        ...watchSignals(options.watch ?? null, peakSec, curve, p, bin),
        channels: channelShares(curve, p, Math.round(4 / bin)),
      },
      viewerClipTitle: topClip(options.viewerClips ?? [], start, end)?.title ?? null,
      chapter: chapter?.title ?? null,
      chatSample: options.messages ? sampleChat(options.messages, peakSec + options.lagSec) : [],
    };
  });

  return { moments, curve };
}

/**
 * The strongest peaks of each non-crowd channel (voice, picture, the AI
 * watching, viewer clips) that the blended ranking left out. A nominee must
 * stand out within its own channel (its top few), still register on the
 * blended line (above 60% of the bar), and not sit in a stretch where chat
 * was mostly alerts and commands.
 */
export function channelChampions(
  curve: HypeCurve,
  opts: { edge: number; minGap: number; threshold: number; chosen: number[]; perChannel: number; maxTotal: number },
): number[] {
  const out: number[] = [];
  const taken = () => [...opts.chosen, ...out];
  const n = curve.hype.length;
  for (const channel of ['voice', 'ai', 'screen', 'viewers'] as const) {
    const series = curve.channels[channel];
    if (!series?.some((v) => v > 0)) continue;
    const peaks: number[] = [];
    for (let i = opts.edge; i < n - opts.edge; i++) {
      const v = series[i];
      if (v <= 0 || v < (series[i - 1] ?? 0) || v <= (series[i + 1] ?? 0)) continue;
      if (curve.hype[i] < opts.threshold * 0.6) continue;
      if ((curve.noiseShare?.[i] ?? 0) > 0.5) continue;
      peaks.push(i);
    }
    peaks.sort((a, b) => series[b] - series[a]);
    let added = 0;
    for (const p of peaks) {
      if (added >= opts.perChannel || out.length >= opts.maxTotal) break;
      if (taken().some((q) => Math.abs(q - p) < opts.minGap)) continue;
      out.push(p);
      added++;
    }
  }
  return out;
}

/**
 * The instant something happened, near the top of the hype curve.
 *
 * Chat's reaction is a plateau several seconds wide even after its delay is
 * taken out, so its maximum lands somewhere inside the reaction rather than
 * on the moment. The streamer's voice is sharper: a shout or a jump in
 * loudness just before the top is the moment. Without one, the moment is
 * where the reaction started to rise.
 */
export function anchorPeak(curve: HypeCurve, top: number, bin: number): number {
  const n = curve.hype.length;
  if (curve.audioZ) {
    let best = -1;
    let bestScore = 2.5;
    for (let i = Math.max(0, top - Math.round(10 / bin)); i <= Math.min(n - 1, top + Math.round(3 / bin)); i++) {
      const v = Math.max(curve.audioZ[i] ?? 0, curve.onsetZ?.[i] ?? 0);
      if (v > bestScore) {
        bestScore = v;
        best = i;
      }
    }
    if (best >= 0) return best;
  }
  const level = curve.hype[top] * 0.6;
  let i = top;
  while (i > 0 && top - i < Math.round(15 / bin) && curve.hype[i - 1] >= level) i--;
  return i;
}

/**
 * Where a clip around a peak starts and ends.
 *
 * The peak is the punchline, not the clip. Viewers need the setup — what was
 * happening, the line before the fail — so the clip opens where the build-up
 * began (the hype curve leaving its normal) and then a little earlier; it
 * ends once the reaction has died down. About two thirds before the peak,
 * one third after, inside the length bounds.
 */
export function momentWindow(
  hype: number[],
  p: number,
  bin: number,
  bounds: { minSec: number; maxSec: number },
  durationSec: number,
): { start: number; end: number } {
  const peak = hype[p];
  const quiet = Math.max(0.6, peak * 0.3);
  const maxBack = Math.round((bounds.maxSec * 0.75) / bin);
  const maxFwd = Math.round((bounds.maxSec * 0.45) / bin);

  let rise = p;
  while (rise > 0 && p - rise < maxBack && hype[rise - 1] > quiet) rise--;
  let fall = p;
  while (fall < hype.length - 1 && fall - p < maxFwd && hype[fall + 1] > quiet) fall++;

  const peakSec = p * bin;
  // Setup: the rise plus a few seconds of what led into it.
  let start = Math.min(rise * bin - 6, peakSec - bounds.minSec * 0.55);
  // Reaction: until it fades, and never less than a few seconds of it.
  let end = Math.max(fall * bin + 2, peakSec + Math.max(4, bounds.minSec * 0.3));

  // Fit the bounds, keeping the peak at roughly two thirds.
  const length = end - start;
  if (length > bounds.maxSec) {
    const after = Math.min(end - peakSec, bounds.maxSec * 0.4);
    end = peakSec + after;
    start = end - bounds.maxSec;
  } else if (length < bounds.minSec) {
    const missing = bounds.minSec - length;
    start -= missing * 0.65;
    end += missing * 0.35;
  }

  if (start < 0) {
    end = Math.min(durationSec, end - start);
    start = 0;
  }
  if (end > durationSec) {
    start = Math.max(0, start - (end - durationSec));
    end = durationSec;
  }
  return { start, end };
}

/** The reaction kind most over-represented around the peak (chat time). */
function dominantReaction(timeline: VodTimeline, chatBin: number, bin: number): ReactionKind | null {
  if (!timeline.reactions || !timeline.chat) return null;
  const from = Math.max(0, chatBin - Math.round(3 / bin));
  const to = Math.min(timeline.chat.length, chatBin + Math.round(15 / bin));
  const total = sumRange(timeline.chat, from, to);
  if (total < 3) return null;
  let best: ReactionKind | null = null;
  let bestScore = 0;
  for (const kind of REACTION_KINDS) {
    // "Clip it" and "???" say how much, not what kind of moment it was.
    if (kind === 'question' || kind === 'clip') continue;
    const series = timeline.reactions[kind];
    const local = sumRange(series, from, to) / total;
    const overall = (sumRange(series, 0, series.length) + 1) / (sumRange(timeline.chat, 0, timeline.chat.length) + 1);
    const lift = local / Math.max(overall, 0.01);
    const score = local >= 0.12 ? lift : 0;
    if (score > bestScore) {
      bestScore = score;
      best = kind;
    }
  }
  return bestScore >= 1.5 ? best : null;
}

/**
 * A dozen chat lines from just after a moment: what the crowd said, for the
 * AI and for the user. The most repeated reactions first, then the longest
 * messages — a long message usually says what happened ("he jumped off the
 * map again"), which an emote cannot.
 */
export function sampleChat(messages: ChatMessage[], chatSec: number, limit = 12): string[] {
  const from = chatSec - 3;
  const to = chatSec + 20;
  const window = sliceByTime(messages, from, to).filter((m) => !CHAT_BOTS.has(m.user.toLowerCase()));
  if (!window.length) return [];

  const counts = new Map<string, { text: string; n: number }>();
  for (const m of window) {
    const gist = messageGist(m.text);
    const entry = counts.get(gist);
    if (entry) entry.n++;
    else counts.set(gist, { text: m.text, n: 1 });
  }
  const repeated = [...counts.values()]
    .filter((e) => e.n >= 3)
    .sort((a, b) => b.n - a.n)
    .slice(0, 4)
    .map((e) => `${e.text.slice(0, 40)} (×${e.n})`);
  const wordy = window
    .filter((m) => m.text.split(/\s+/).length >= 4 && !/https?:\/\//.test(m.text))
    .sort((a, b) => b.text.length - a.text.length)
    .slice(0, limit - repeated.length)
    .map((m) => m.text.slice(0, 140));
  return [...repeated, ...wordy].slice(0, limit);
}

/** Messages with from <= t < to, from a time-sorted list. */
export function sliceByTime(messages: ChatMessage[], from: number, to: number): ChatMessage[] {
  let lo = 0;
  let hi = messages.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (messages[mid].t < from) lo = mid + 1;
    else hi = mid;
  }
  const out: ChatMessage[] = [];
  for (let i = lo; i < messages.length && messages[i].t < to; i++) out.push(messages[i]);
  return out;
}

/** Viewer clips overlapping a window: how many, and their views together. */
export function clipStats(clips: ViewerClip[], start: number, end: number): { viewerClips: number; viewerClipViews: number } {
  const hits = clips.filter((c) => c.end > start && c.start < end);
  return { viewerClips: hits.length, viewerClipViews: hits.reduce((s, c) => s + c.views, 0) };
}

function topClip(clips: ViewerClip[], start: number, end: number): ViewerClip | null {
  return clips.filter((c) => c.end > start && c.start < end).sort((a, b) => b.views - a.views)[0] ?? null;
}

/** What the AI saw around a moment, when it watched the stream. */
function watchSignals(
  watch: { frames: WatchFrame[]; stepSec: number } | null,
  t: number,
  curve: HypeCurve,
  p: number,
  bin: number,
): { watchInterest?: number; watchTag?: string | null } {
  if (!watch?.frames.length) return {};
  const seen = watchAt(watch.frames, t, watch.stepSec);
  return {
    watchInterest: round(Math.max(seen?.interest ?? 0, peakAround(curve.watch, p, Math.round(watch.stepSec / bin))), 2),
    watchTag: seen?.tag || null,
  };
}

/** Each channel's share of the verdict around a bin: what carried this moment. */
export function channelShares(curve: HypeCurve, p: number, radius: number): Partial<Record<Channel, number>> {
  const peak: Partial<Record<Channel, number>> = {};
  let total = 0;
  for (const ch of CHANNELS) {
    const v = peakAround(curve.channels[ch], p, radius);
    if (v > 0) {
      peak[ch] = v;
      total += v;
    }
  }
  if (total <= 0) return {};
  for (const ch of Object.keys(peak) as Channel[]) peak[ch] = round((peak[ch] ?? 0) / total, 2);
  return peak;
}

/**
 * How long the hype stayed up after its top. A two-second blip is a
 * notification sound; a minute of chat still going is the moment of the
 * stream. Short dips (under 4 s) do not end it.
 */
export function sustainAfter(hype: number[], top: number, floor: number, bin: number): number {
  const dip = Math.round(4 / bin);
  const cap = Math.round(90 / bin);
  let last = top;
  let below = 0;
  for (let i = top + 1; i < hype.length && i - top <= cap; i++) {
    if (hype[i] >= floor) {
      last = i;
      below = 0;
    } else if (++below > dip) break;
  }
  return (last - top) * bin;
}

function peakAround(series: number[] | null, i: number, radius: number): number {
  if (!series) return 0;
  let best = 0;
  for (let j = Math.max(0, i - radius); j <= Math.min(series.length - 1, i + radius); j++) best = Math.max(best, series[j]);
  return best;
}

/** Share of chat messages in a part series, over the reaction window after a chat-clock bin. */
function shareAround(part: number[] | null, all: number[] | null, chatBin: number, bin: number): number {
  if (!part || !all) return 0;
  const from = Math.max(0, chatBin - Math.round(3 / bin));
  const to = Math.min(all.length, chatBin + Math.round(15 / bin));
  const total = sumRange(all, from, to);
  return total >= 3 ? sumRange(part, from, to) / total : 0;
}

function sumRange(series: ArrayLike<number>, from: number, to: number): number {
  let s = 0;
  for (let i = Math.max(0, from); i < Math.min(series.length, to); i++) s += series[i];
  return s;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
