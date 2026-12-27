/**
 * Turning the moments of a stream into clips, once their sections have been
 * downloaded and transcribed.
 *
 * This is the stream algorithm's second half; the first (moments.ts,
 * periods.ts) found *where* to look from chat and audio alone. Here each
 * moment gets:
 *
 *   - **boundaries that respect speech** — the window found from the hype
 *     curve is moved to the start of the sentence that sets the moment up,
 *     and to the end of the sentence that closes the reaction;
 *   - **the AI's verdict**, when a model is configured — keep or drop, its
 *     own start and end, a title — with chat's own words as evidence;
 *   - **a score** that leads with the audience's reaction and weighs in the
 *     transcript and the AI.
 *
 * Clips are always kept inside the section they came from: past its edge is
 * a different part of the broadcast.
 */
import 'server-only';
import { onFinalsModel, resolveAIProvider } from '@/ai/registry';
import { buildLines, type TranscriptLine } from '@/ai/discovery';
import { judgeMoments, type MomentBrief, type MomentVerdict } from '@/ai/stream-judge';
import { RANK_LIMIT, applyRanking, rankWithAI } from '@/ai/rank';
import { applyTaste, nudgeWindow, preferencePrompt, type EdgeHabit, type TasteModel, type ClipExamples } from '@/ai/taste';
import { trimShowTalk } from '@/ai/edges';
import { briefText, buildBrief, type ContentBrief } from '@/ai/brief';
import { PLAYBOOK, explainKind, guessStreamKind, isMomentKind, type KindGuess } from '@/ai/moment-kinds';
import { factorLabel } from '@/types';
import { scoreCandidate } from '@/ai/scoring';
import { buildDocumentFrequency, generateMetadata } from '@/ai/metadata';
import type { NicheDetection } from '@/ai/niche';
import type { ClipCandidate, ProcessingOptions, ScoreBreakdown, TranscriptSegmentData } from '@/types';
import { energyAt, type EnergyEnvelope } from '@/video/audio-energy';
import type { RequestImage } from '@/ai/providers/types';
import { windowActionStrength } from '@/ai/action';
import { fromVodTime, sectionAt } from './sections';
import { isTalkCategory } from './probe';
import type { VodMode, VodMoment, VodSection, VodState } from './types';
import { instructionLines } from '@/ai/instructions';

export const STREAM_SCORER_VERSION = 'stream-v2';

/** The judge's own bar: under this (0-1) its scale says "not a clip". */
const MIN_JUDGE_SCORE = 0.45;
/** Without a verdict: a moment under this share of the stream's best score is left out. */
const RELATIVE_FLOOR = 0.6;

export interface StreamAnalyzeInput {
  state: VodState;
  segments: TranscriptSegmentData[];
  options: ProcessingOptions;
  /** Bounds for this mode, already resolved. */
  minSec: number;
  maxSec: number;
  target: number;
  transcriptionConfidence: number;
  energy?: EnergyEnvelope;
  /**
   * Grabs still frames of the joined file at the given seconds, for a model
   * that can see. Absent (or failing) means the AI judges from text alone.
   */
  frameAt?: (seconds: number[]) => Promise<RequestImage[]>;
  /** What this user's past picks and trims taught (services/feedback). */
  learned?: { taste: TasteModel | null; edges: EdgeHabit | null; examples?: ClipExamples | null } | null;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  onDegraded?: (reason: string) => void;
}

export interface StreamAnalyzeResult {
  candidates: ClipCandidate[];
  selected: ClipCandidate[];
  rejected: Array<{ candidate: ClipCandidate; reason: string }>;
  provider: string;
  llmRefined: boolean;
  niche: NicheDetection & { applied: boolean; label: string | null; rationale: string | null };
  actionCandidates: number;
  actionBalance: number;
  discovery: null;
  stream: { moments: number; judged: number; droppedByAi: number; mode: VodMode };
  brief: ContentBrief | null;
}


export async function analyzeStream(input: StreamAnalyzeInput): Promise<StreamAnalyzeResult> {
  const { state, segments, minSec, maxSec, options } = input;
  const mode = state.mode;
  const moments = state.moments;
  const lines = buildLines(segments);

  const { provider } = resolveAIProvider();
  // A model that holds more reads more of the stream around each moment.
  const wide = provider.contextTokens() >= 100_000;

  // --- 1. Each moment, placed in the joined file and fitted to speech ------
  const placed = moments
    .map((m) => placeMoment(m, state.sections, lines, { minSec, maxSec, mode, wide }))
    .filter((p): p is PlacedMoment => p !== null);
  input.onProgress?.(0.1);

  // --- 1b. The brief: what this stream is, from everything downloaded --------
  let brief: ContentBrief | null = null;
  if (provider.id !== 'heuristic' && lines.length) {
    try {
      brief = await buildBrief(provider, lines, {
        kind: 'stream',
        title: state.info.title,
        extra: [
          state.info.channel ? `Channel: ${state.info.channel}` : null,
          state.info.categories.length || state.info.chapters.length
            ? `Categories: ${[...new Set([...state.info.chapters.map((c) => c.title), ...state.info.categories])].slice(0, 6).join(', ')}`
            : null,
          ...instructionLines(options),
        ].filter((x): x is string => Boolean(x)),
        signal: input.signal,
      });
    } catch (err) {
      input.onDegraded?.(`${provider.label} could not read the stream for context (${(err as Error).message}); moments are judged one by one.`);
    }
  }
  const context = briefText(brief, [preferencePrompt(input.learned, factorLabel), ...instructionLines(options)]) || undefined;
  input.onProgress?.(0.15);

  // --- 2. The AI's verdict ---------------------------------------------------
  let verdicts = new Map<string, MomentVerdict>();
  let llmRefined = false;
  if (provider.id !== 'heuristic' && placed.some((p) => p.brief.lines.length)) {
    const frameAt = input.frameAt;
    const sees = frameAt ? await provider.supportsVision().catch(() => false) : false;
    const judged = await judgeMoments(
      provider,
      placed.map((p) => p.brief),
      {
        minSec,
        maxSec,
        mode,
        title: state.info.title,
        channel: state.info.channel,
        concurrency: provider.id === 'ollama' ? 1 : 3,
        signal: input.signal,
        onProgress: (f) => input.onProgress?.(0.15 + f * 0.6),
        frames: sees && frameAt ? (b) => frameAt(b.frameTimes ?? []) : undefined,
        context,
      },
    );
    verdicts = judged.verdicts;
    llmRefined = verdicts.size > 0;
    if (judged.failed && judged.failed >= placed.length) {
      input.onDegraded?.(`${provider.label} could not judge the moments (${judged.firstError}) — they were ranked from chat and audio alone.`);
    } else if (judged.failed) {
      input.onDegraded?.(`${provider.label} failed on ${judged.failed} of ${placed.length} moments (${judged.firstError}).`);
    }
  } else if (provider.id === 'heuristic') {
    input.onDegraded?.('No AI model configured — stream moments were ranked from chat and audio, without a second opinion on the content.');
  }
  input.onProgress?.(0.8);

  // --- 3. Final windows, scores and text -------------------------------------
  const df = buildDocumentFrequency(placed.map((p) => textBetween(lines, p.start, p.end)));
  const candidates = placed.map((p) => {
    const verdict = verdicts.get(p.moment.id) ?? null;
    // Without the AI's endLine, a Short ends when the streamer's reaction does
    // — not at a fixed distance from the peak.
    const fitted = verdict
      ? applyVerdict(p, verdict, { minSec, maxSec, mode })
      : mode === 'shorts'
        ? followReaction({ start: p.start, end: p.end }, p.peak, input.energy, lines, p.section, maxSec)
        : { start: p.start, end: p.end };
    // The user's habit with edges, inside the section and — for a Short —
    // never cutting the moment chat reacted to.
    const nudged = nudgeWindow(fitted, input.learned?.edges ?? null, lines, {
      lo: p.section.start,
      hi: p.section.end,
      minSec,
      maxSec,
      keep: mode === 'shorts' ? { start: p.peak - 1, end: p.peak + 1 } : undefined,
    });
    // A Short does not open on a greeting or on the rest of an earlier sentence, as long as the moment stays in.
    const clean = mode === 'shorts' ? trimShowTalk(nudged, lines, minSec) : nudged;
    const window = clean.start <= p.peak - 1 && clean.end >= p.peak + 1 ? clean : nudged;
    return { moment: p.moment, ...buildCandidate(p, window, verdict, {
      lines,
      segments,
      df,
      count: placed.length,
      input,
    }) };
  });

  // --- 3b. The finalists, compared side by side ------------------------------
  if (llmRefined) {
    const finalists = [...candidates]
      .filter((r) => r.verdict?.keep !== false)
      .sort((a, b) => b.c.score.total - a.c.score.total)
      .slice(0, RANK_LIMIT);
    try {
      const standings = await onFinalsModel(provider, (judge) => rankWithAI(
        judge,
        finalists.map((r, i) => ({
          id: `c${i}`,
          title: r.c.title,
          text: mode === 'long' ? `${r.c.reason} ${r.c.description}` : r.c.transcript,
          durationSec: r.c.end - r.c.start,
          context: `${r.c.kind && isMomentKind(r.c.kind) ? `a ${PLAYBOOK[r.c.kind].label.toLowerCase()}; ` : ''}${rankEvidence(r.moment)}`,
        })),
        { mode, signal: input.signal, context },
      ), input.onDegraded);
      if (standings) {
        const byCandidate = new Map(finalists.map((r, i) => [r.c, standings.get(`c${i}`)!]));
        const blended = applyRanking(candidates.map((r) => r.c), byCandidate);
        candidates.forEach((r, i) => (r.c = blended[i]));
      }
    } catch (err) {
      input.onDegraded?.(`${provider.label} could not compare the finalists (${(err as Error).message}); clips keep their individual scores.`);
    }
  }
  if (input.learned?.taste) {
    const tasted = applyTaste(candidates.map((r) => r.c), input.learned.taste);
    candidates.forEach((r, i) => (r.c = tasted[i]));
  }
  input.onProgress?.(0.9);

  // --- 4. Selection ----------------------------------------------------------
  const ranked = [...candidates].sort((a, b) => b.c.score.total - a.c.score.total);
  const selected: ClipCandidate[] = [];
  const rejected: StreamAnalyzeResult['rejected'] = [];
  // Fewer good clips beat a quota filled with bad ones. A moment the AI
  // dropped, or scored as "not a clip" on its scale (under 45), is not used
  // to make up the numbers — only if nothing at all survived does the best of
  // them come back, so a run never ends empty-handed. Without a verdict (no
  // model, or its call failed) a moment far below this stream's best is
  // left out too.
  const top = ranked[0]?.c.score.total ?? 0;
  const verdictOk = (r: (typeof ranked)[number]) => !r.verdict || (r.verdict.keep !== false && r.verdict.score >= MIN_JUDGE_SCORE);
  const kept = ranked.filter((r) => verdictOk(r) && (r.verdict || r.c.score.total >= top * RELATIVE_FLOOR));
  const dropped = ranked.filter((r) => !kept.includes(r));
  for (const r of [...kept, ...dropped]) {
    const fill = !kept.includes(r);
    if (selected.length >= input.target || (fill && selected.length >= 1)) {
      rejected.push({
        candidate: r.c,
        reason: !fill
          ? 'Below the cut.'
          : r.verdict?.keep === false
            ? 'The AI judged it not worth a clip.'
            : r.verdict
              ? 'The AI scored it below the bar for a clip.'
              : 'Far below the best moments of this stream.',
      });
      continue;
    }
    if (selected.some((s) => overlap(s, r.c) > 0.3)) {
      rejected.push({ candidate: r.c, reason: 'Overlaps a stronger clip.' });
      continue;
    }
    selected.push(r.c);
  }
  selected.sort((a, b) => a.start - b.start);
  input.onProgress?.(1);

  return {
    candidates: candidates.map((c) => c.c),
    selected,
    rejected,
    provider: provider.id,
    llmRefined,
    niche: streamNiche(state),
    actionCandidates: 0,
    actionBalance: 0,
    discovery: null,
    stream: {
      moments: moments.length,
      judged: verdicts.size,
      droppedByAi: [...verdicts.values()].filter((v) => !v.keep).length,
      mode,
    },
    brief,
  };
}

/**
 * What kind of stream this is, in the terms the rest of the pipeline uses.
 * A game category means gameplay — which is what turns on facecam detection
 * and the split layout (cam on top, game below) that stream clips are known
 * for. A talking category frames like a podcast.
 */
export function streamNiche(state: VodState): StreamAnalyzeResult['niche'] {
  const titles = [...state.info.chapters.map((c) => c.title), ...state.info.categories];
  const talk = titles.filter((t) => isTalkCategory(t)).length;
  const game = titles.length - talk;
  const niche = titles.length && talk > game ? 'podcast' : 'gameplay';
  return {
    niche,
    confidence: titles.length ? 0.9 : 0.6,
    scores: {} as never,
    reasons: titles.length ? [`stream category: ${[...new Set(titles)].slice(0, 3).join(', ')}`] : ['a live-stream VOD'],
    applied: true,
    label: niche === 'gameplay' ? 'Live stream (gameplay)' : 'Live stream (talking)',
    rationale:
      niche === 'gameplay'
        ? 'Clips get the facecam found and a split layout when there is one.'
        : 'Framing follows the speaker.',
  };
}

// ---------------------------------------------------------------------------

interface PlacedMoment {
  moment: VodMoment;
  section: VodSection;
  /** Joined-file seconds. */
  peak: number;
  start: number;
  end: number;
  brief: MomentBrief;
  /** What kind of ideal moment the signals say this is. */
  guess: KindGuess;
}

function placeMoment(
  moment: VodMoment,
  sections: VodSection[],
  lines: TranscriptLine[],
  opts: { minSec: number; maxSec: number; mode: VodMode; wide?: boolean },
): PlacedMoment | null {
  const peak = fromVodTime(sections, moment.peak) ?? fromVodTime(sections, (moment.start + moment.end) / 2);
  if (peak === null) return null;
  const section = sectionAt(sections, peak);
  if (!section) return null;
  const start = Math.max(section.start, fromVodTime(sections, moment.start) ?? section.start);
  const end = Math.min(section.end, fromVodTime(sections, moment.end) ?? section.end);

  const inSection = lines.filter((l) => l.start >= section.start - 0.01 && l.end <= section.end + 0.01);

  // Name the moment from its signals and what was said around it, then give
  // a Short the room that kind needs: a story its setup, a rage its aftermath.
  const nearText = inSection
    .filter((l) => l.end > peak - 25 && l.start < peak + 10)
    .map((l) => l.text)
    .join(' ');
  const guess = guessStreamKind({
    dominant: moment.signals.dominant,
    reactionZ: moment.signals.reactionZ,
    audioZ: Math.max(moment.signals.audioZ, moment.signals.onsetZ ?? 0),
    motionZ: moment.signals.motionZ ?? 0,
    clipRequests: moment.signals.clipRequests,
    streamerCall: streamerCallStrength(nearText),
    sustainSec: moment.signals.sustainSec ?? 0,
    talkCategory: isTalkCategory(moment.chapter ?? moment.label ?? ''),
    text: nearText,
    bursts: moment.signals.burstZ ?? 0,
    bright: moment.signals.brightZ ?? 0,
    seen: moment.signals.watchTag ? { tag: moment.signals.watchTag, interest: moment.signals.watchInterest ?? 0 } : null,
  });
  let from = start;
  let to = end;
  if (opts.mode === 'shorts') {
    const shape = PLAYBOOK[guess.kind].shape;
    from = Math.max(section.start, Math.min(start, peak - shape.setup));
    to = Math.min(section.end, Math.max(end, peak + shape.after));
    if (to - from > opts.maxSec) {
      // Too long for the limit: keep the kind's balance of setup and payoff.
      const share = shape.setup / (shape.setup + shape.after);
      from = Math.max(from, peak - opts.maxSec * share);
      to = Math.min(to, from + opts.maxSec);
    }
  }
  const snapped = snapToSpeech(from, to, peak, inSection, { ...opts, section });

  // What the AI reads: Shorts get the minutes around the peak; a long period
  // gets its edges in full and its middle sampled, so an hour of talk still
  // fits a local model's context.
  const briefLines =
    opts.mode === 'long'
      ? sampleLong(inSection.filter((l) => l.end > start - 30 && l.start < end + 30), opts.wide ? 600 : 160)
      : inSection.filter((l) => l.end > peak - (opts.wide ? 240 : 150) && l.start < peak + (opts.wide ? 110 : 70));
  const ids = briefLines.map((l, i) => ({ ...l, id: i }));
  let peakLine = ids.findIndex((l) => l.end >= peak);
  if (peakLine < 0) peakLine = ids.length - 1;
  const frameTimes = momentFrameTimes(peak, snapped, section, opts.mode);

  return {
    moment,
    section,
    peak,
    start: snapped.start,
    end: snapped.end,
    brief: {
      id: moment.id,
      lines: ids,
      peakLine: opts.mode === 'long' ? -1 : peakLine,
      chatSample: moment.chatSample,
      dominant: moment.signals.dominant,
      clipRequests: moment.signals.clipRequests,
      category: moment.chapter ?? moment.label ?? null,
      viewerClips: moment.signals.viewerClips ?? 0,
      viewerClipTitle: moment.viewerClipTitle ?? null,
      frameTimes,
      kindHint: `${PLAYBOOK[guess.kind].label}${guess.evidence.length ? ` (${guess.evidence.join(', ')})` : ''}`,
      thermometers: thermometerLine(moment),
    },
    guess,
  };
}

/**
 * Where to look. For a Short: the build-up, the instant chat reacted to, and
 * the reaction itself. For a long video: three points spread across it, so
 * the model can tell a match from a menu from a "be right back" screen.
 */
export function momentFrameTimes(
  peak: number,
  window: { start: number; end: number },
  section: Pick<VodSection, 'start' | 'end'>,
  mode: VodMode,
): number[] {
  const clamp = (t: number) => round(Math.min(section.end - 0.5, Math.max(section.start + 0.1, t)));
  const times =
    mode === 'long'
      ? [0.15, 0.5, 0.85].map((f) => window.start + (window.end - window.start) * f)
      : [peak - 6, peak - 1.5, peak + 2.5];
  return [...new Set(times.map(clamp))];
}

function sampleLong(lines: TranscriptLine[], limit = 160): TranscriptLine[] {
  if (lines.length <= limit) return lines;
  const edge = Math.round(limit / 4);
  const head = lines.slice(0, edge);
  const tail = lines.slice(-edge);
  const middle = lines.slice(edge, -edge);
  const step = Math.ceil(middle.length / (limit - 2 * edge));
  return [...head, ...middle.filter((_, i) => i % step === 0), ...tail];
}

/**
 * Move a window's edges onto sentence boundaries.
 *
 * The start goes to the beginning of the line it falls in — or, if that line
 * started long before, to the next line — so the clip never opens mid-word.
 * The end goes to the end of the line it falls in, if that is close. Both
 * stay inside the section and around the peak.
 */
export function snapToSpeech(
  start: number,
  end: number,
  peak: number,
  lines: Array<Pick<TranscriptLine, 'start' | 'end'>>,
  opts: { minSec: number; maxSec: number; mode: VodMode; section: Pick<VodSection, 'start' | 'end'> },
): { start: number; end: number } {
  const reach = opts.mode === 'long' ? 25 : 8;
  let s = start;
  let e = end;

  const opening = lines.find((l) => l.start <= s && l.end > s);
  if (opening) {
    if (s - opening.start <= reach) s = opening.start;
    else {
      const next = lines.find((l) => l.start > s);
      if (next && next.start < peak - 2) s = next.start;
    }
  } else {
    // In a pause: start on the next line if it comes soon, else keep the pause short.
    const next = lines.find((l) => l.start > s);
    if (next && next.start - s <= 3 && next.start < peak - 2) s = Math.max(s, next.start - 0.3);
  }

  const closing = lines.find((l) => l.start < e && l.end >= e);
  if (closing && closing.end - e <= reach) e = closing.end + 0.25;

  e = Math.max(e, Math.min(opts.section.end, peak + 3));
  s = Math.max(opts.section.start, s);
  e = Math.min(opts.section.end, e);
  if (e - s > opts.maxSec) {
    if (peak - s > opts.maxSec * 0.7) s = Math.max(s, e - opts.maxSec);
    e = Math.min(e, s + opts.maxSec);
  }
  if (e - s < opts.minSec) {
    const missing = opts.minSec - (e - s);
    s = Math.max(opts.section.start, s - missing * 0.6);
    e = Math.min(opts.section.end, s + opts.minSec);
  }
  return { start: round(s), end: round(e) };
}

/**
 * Carry a Short's end through the streamer's reaction.
 *
 * The heuristic window closes a fixed distance after the peak, which cuts a
 * long laugh or a rant mid-flow. The streamer's voice says when the reaction
 * is over: while the loudness right after the current end stays well above
 * how loud they normally talk (the minute before the moment), the end moves
 * on — a second at a time, at most 25 s past the peak and within the clip
 * limit — then lands on a sentence end. It only ever
 * extends; a reaction that ended early keeps the window as it was.
 */
export function followReaction(
  window: { start: number; end: number },
  peak: number,
  energy: EnergyEnvelope | undefined,
  lines: Array<Pick<TranscriptLine, 'start' | 'end'>>,
  section: Pick<VodSection, 'start' | 'end'>,
  maxSec: number,
): { start: number; end: number } {
  if (!energy?.values.length) return window;
  const mean = (a: number, b: number) => {
    let sum = 0;
    let n = 0;
    for (let t = a; t < b; t += 0.25) {
      sum += energyAt(energy, t);
      n++;
    }
    return n ? sum / n : 0;
  };
  // "Normal" is the median second of the minute before the moment.
  const before: number[] = [];
  for (let t = Math.max(section.start, peak - 60); t < peak - 8; t += 1) before.push(mean(t, t + 1));
  if (before.length < 10) return window;
  before.sort((a, b) => a - b);
  const normal = before[Math.floor(before.length / 2)];
  const loud = Math.max(normal * 1.5, normal + 0.06);

  const limit = Math.min(section.end, peak + 25, window.start + maxSec);
  let end = window.end;
  while (end + 1 <= limit && mean(end, end + 2) > loud) end += 1;
  if (end === window.end) return window;
  // Never mid-sentence: finish the one it is in, or end on the one before.
  const line = lines.find((l) => l.start < end && l.end >= end);
  if (line) {
    if (line.end + 0.25 <= limit && line.end - end <= 5) end = line.end + 0.25;
    else {
      const previous = [...lines].reverse().find((l) => l.end < line.start + 0.01);
      if (!previous || previous.end + 0.25 <= window.end) return window;
      end = previous.end + 0.25;
    }
  }
  return { start: window.start, end: round(Math.min(end, limit)) };
}

/** The AI's boundaries, if they are usable; the heuristic ones otherwise. */
function applyVerdict(
  p: PlacedMoment,
  v: MomentVerdict,
  opts: { minSec: number; maxSec: number; mode: VodMode },
): { start: number; end: number } {
  const first = p.brief.lines[v.startLine];
  const last = p.brief.lines[v.endLine];
  if (!first || !last) return { start: p.start, end: p.end };
  let start = Math.max(p.section.start, first.start);
  let end = Math.min(p.section.end, last.end + 0.25);
  // A Shorts clip has to contain the moment chat reacted to.
  if (opts.mode === 'shorts' && (start > p.peak + 1 || end < p.peak - 1)) return { start: p.start, end: p.end };
  const length = end - start;
  if (length < opts.minSec * 0.8) {
    const grow = opts.minSec - length;
    start = Math.max(p.section.start, start - grow * 0.5);
    end = Math.min(p.section.end, start + opts.minSec);
  } else if (length > opts.maxSec * 1.1) {
    if (opts.mode === 'shorts') {
      // Keep the AI's opening, cut the tail — but never before the peak.
      end = Math.max(Math.min(end, start + opts.maxSec), Math.min(p.section.end, p.peak + 3));
      start = Math.max(start, end - opts.maxSec);
    } else {
      end = start + opts.maxSec;
    }
  }
  return { start: round(start), end: round(end) };
}

function buildCandidate(
  p: PlacedMoment,
  window: { start: number; end: number },
  verdict: MomentVerdict | null,
  ctx: {
    lines: TranscriptLine[];
    segments: TranscriptSegmentData[];
    df: Map<string, number>;
    count: number;
    input: StreamAnalyzeInput;
  },
): { c: ClipCandidate; verdict: MomentVerdict | null } {
  const { input } = ctx;
  const windowSegments = ctx.segments.filter((s) => s.end > window.start && s.start < window.end);
  const text = windowSegments.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim();

  const transcriptScore = scoreCandidate(
    {
      text,
      segments: windowSegments,
      start: window.start,
      end: window.end,
      videoDurationSec: p.section.end,
      transcriptionConfidence: input.transcriptionConfidence,
      speakerCount: new Set(windowSegments.map((s) => s.speaker)).size || 1,
      actionStrength: windowActionStrength(input.energy, window.start, window.end),
    },
    input.options.weights,
  );

  // What the streamer said in the seconds around the peak.
  const nearPeak = windowSegments
    .filter((s) => s.end > p.peak - 12 && s.start < p.peak + 8)
    .map((s) => s.text)
    .join(' ');
  const base = streamScore(p.moment, transcriptScore, verdict, input.state.mode, streamerCallStrength(nearPeak), input.options.streamNeurons);
  // The kind: the AI's when it named one, the signals' otherwise. A moment
  // that clearly is one of the ideal kinds edges up; one that is none of
  // them edges down — "something happened" is not yet a clip.
  const kind = verdict?.kind ?? p.guess.kind;
  const nudge = verdict?.kind ? 0 : p.guess.confidence >= 0.6 ? 2 : p.guess.confidence < 0.35 ? -2 : 0;
  const label = PLAYBOOK[kind].label;
  const score = {
    ...base,
    total: round(Math.max(0, Math.min(99, base.total + nudge)), 1),
    highlights: [label, ...base.highlights.filter((h) => h !== label)].slice(0, 4),
  };
  const meta = generateMetadata(text, input.options.focus, ctx.df, ctx.count);
  const title = verdict?.title || fallbackTitle(p.moment, meta.title, input.state.mode);

  return {
    verdict,
    c: {
      start: window.start,
      end: window.end,
      title,
      description: verdict?.description || meta.description,
      hook: verdict?.hook || meta.hook,
      reason: verdict?.reason
        ? `${label}: ${verdict.reason}`
        : `${explainKind(verdict?.kind ? { kind: verdict.kind, confidence: 1, evidence: [] } : p.guess)} ${streamReason(p.moment, input.state.mode)}`,
      transcript: text,
      hashtags: verdict?.hashtags.length ? verdict.hashtags : meta.hashtags,
      keywords: meta.keywords,
      score,
      segmentIndices: windowSegments.map((s) => s.index),
      thumbnailTime: round(Math.min(window.end - 0.5, Math.max(window.start + 0.5, p.peak - 1))),
      origin: 'stream',
      kind,
    },
  };
}

/**
 * Every thermometer at the peak, in one line, for the judge's verdict: what
 * share of the fused line each channel carried, what the voice did, what the
 * AI saw when it watched.
 */
export function thermometerLine(m: VodMoment): string {
  const s = m.signals;
  const names: Record<string, string> = { crowd: 'chat', voice: 'voice', screen: 'screen', ai: 'AI watch', viewers: 'viewer clips' };
  const shares = Object.entries(s.channels ?? {})
    .filter(([, v]) => (v ?? 0) >= 0.05)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .map(([k, v]) => `${names[k] ?? k} ${Math.round((v ?? 0) * 100)}%`);
  const parts = [
    shares.length ? `what carried it: ${shares.join(', ')}` : null,
    s.chatZ >= 2 ? `chat +${s.chatZ.toFixed(1)}σ` : null,
    Math.max(s.audioZ, s.onsetZ ?? 0) >= 2 ? `voice +${Math.max(s.audioZ, s.onsetZ ?? 0).toFixed(1)}σ` : null,
    (s.brightZ ?? 0) >= 2 ? 'screaming' : null,
    (s.burstZ ?? 0) >= 2 ? 'laughing/cheering bursts' : null,
    (s.motionZ ?? 0) >= 2.5 ? 'busy screen' : null,
    s.watchTag ? `AI watching saw "${s.watchTag}" (${Math.round((s.watchInterest ?? 0) * 10)}/10)` : null,
  ].filter(Boolean);
  return parts.join('; ');
}

/** What the audience did, in one line, for the side-by-side comparison. */
function rankEvidence(m: VodMoment): string {
  const parts = [
    m.signals.dominant ? `chat reacted with ${m.signals.dominant}` : 'chat reacted',
    m.signals.clipRequests > 0 ? `${m.signals.clipRequests} asked to clip it` : null,
    m.signals.viewerClips ? `viewers clipped it ${m.signals.viewerClips}×` : null,
  ];
  return parts.filter(Boolean).join(', ');
}

const sat = (v: number, k: number) => (v <= 0 ? 0 : 1 - Math.exp(-v / k));

/**
 * What a streamer says when something just happened: asking chat to clip it,
 * swearing in disbelief, checking chat saw it. Heard in the transcript right
 * around the peak, it is the streamer confirming the moment.
 */
const STREAMER_CALLS: RegExp[] = [
  /\b(?:clip (?:that|it|this)|someone clip|clipa(?:m)?(?: isso| a[ií])?|clipem|clipea(?:lo)?|clipeen)\b/i,
  /\b(?:oh my god|oh my gosh|no way|what the (?:hell|heck|fuck)|let'?s go+|holy (?:shit|moly|cow)|are you kidding|i can'?t believe|did you see that)\b/i,
  /\b(?:meu deus|n[ãa]o acredito|caralho|que isso|nossa senhora|bora+|vamo+s?|olha isso|viu isso|vocês viram)\b/i,
  /\b(?:dios m[ií]o|no puede ser|no mames|qu[eé] fue eso|vamos+)\b/i,
  /\bchat,? (?:did you|you saw|look|olha|viu|vieron)\b/i,
];

export function streamerCallStrength(text: string): number {
  const hits = STREAMER_CALLS.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
  return Math.min(1, hits * 0.5);
}

/**
 * The audience leads. A moment chat exploded over is worth more than a
 * well-formed sentence nobody reacted to — that is the difference between a
 * stream and a podcast. The transcript still counts (a clip has to make sense
 * on its own), and the AI's read of the content, when there is one, carries
 * a third.
 */
export function streamScore(
  m: VodMoment,
  transcript: ScoreBreakdown,
  verdict: MomentVerdict | null,
  mode: VodMode,
  streamerCall = 0,
  /** A learning preset's multipliers for the stream factors (1 = as below). */
  neurons: Partial<Record<string, number>> = {},
): ScoreBreakdown {
  const w = (key: string, base: number) => base * Math.min(2.5, Math.max(0.25, neurons[key] ?? 1));
  const sig = m.signals;
  const clipViews = sig.viewerClipViews ?? 0;
  const stream = {
    chatSurge: round(sat(sig.chatZ, 3), 4),
    chatReaction: round(sat(sig.reactionZ, 3), 4),
    clipRequests: round(Math.min(1, sig.clipRequests / 3), 4),
    crowdConsensus: round(Math.min(1, Math.max(0, sig.consensus)), 4),
    voiceEnergy: round(sat(Math.max(sig.audioZ, sig.onsetZ ?? 0), 2.5), 4),
    viewerClips: round(sig.viewerClips ? Math.min(1, 0.45 + 0.2 * sig.viewerClips + 0.06 * Math.log2(1 + clipViews)) : 0, 4),
    streamerCall: round(streamerCall, 4),
    screenAction: round(sat(sig.motionZ ?? 0, 3), 4),
    sustained: round(sat(sig.sustainSec ?? 0, 15), 4),
    voiceTone: round(sat(Math.max(sig.brightZ ?? 0, sig.burstZ ?? 0, 0.8 * (sig.camZ ?? 0)), 2.5), 4),
    ...(typeof sig.watchInterest === 'number' ? { aiWatch: round(sig.watchInterest, 4) } : {}),
    ...(verdict ? { aiVerdict: round(verdict.score, 4) } : {}),
  };
  const transcriptNorm = Math.max(0, (transcript.total - 20) / 79);
  const surge = Math.max(w('chatSurge', 0.11) * stream.chatSurge, w('crowdConsensus', 0.11) * stream.crowdConsensus);
  const terms = [
    w('chatReaction', 0.13) * stream.chatReaction,
    w('clipRequests', 0.08) * stream.clipRequests,
    w('voiceEnergy', 0.08) * stream.voiceEnergy,
    surge,
    w('viewerClips', 0.1) * stream.viewerClips,
    w('streamerCall', 0.05) * stream.streamerCall,
    w('screenAction', 0.03) * stream.screenAction,
    w('sustained', 0.05) * stream.sustained,
    w('voiceTone', 0.05) * stream.voiceTone,
    // The AI's eye counts like a second pair of viewers: strong when sure.
    (w('aiWatch', 0.12) * Math.max(0, ((stream as { aiWatch?: number }).aiWatch ?? 0) - 0.4)) / 0.6,
  ];
  // Neurons shift the balance between the signals, not the overall level:
  // the weights are scaled back to the sum they had.
  const baseSum = 0.42 + 0.13 + 0.08 + 0.08 + 0.11 + 0.1 + 0.05 + 0.03 + 0.05 + 0.05 + 0.12;
  const tunedSum =
    0.42 +
    [
      w('chatReaction', 0.13), w('clipRequests', 0.08), w('voiceEnergy', 0.08),
      Math.max(w('chatSurge', 0.11), w('crowdConsensus', 0.11)), w('viewerClips', 0.1), w('streamerCall', 0.05),
      w('screenAction', 0.03), w('sustained', 0.05), w('voiceTone', 0.05), w('aiWatch', 0.12),
    ].reduce((a, b) => a + b, 0);
  let crowd = (0.42 * m.strength + terms.reduce((a, b) => a + b, 0)) * (baseSum / tunedSum);
  // Mostly alerts and raid spam: the crowd was cheering the channel, not this.
  crowd *= 1 - 0.6 * Math.min(1, Math.max(0, ((sig.noiseShare ?? 0) - 0.2) / 0.5));
  // Viewers clipping it, or the streamer calling it, is worth something even
  // when chat was slow — a small chat can still have a great moment.
  crowd = Math.max(crowd, 0.55 * stream.viewerClips, 0.35 * stream.streamerCall);
  const verdictW = w('aiVerdict', 0.35);
  const blended = verdict
    ? (0.45 * crowd + verdictW * verdict.score + 0.2 * transcriptNorm) / (0.65 + verdictW)
    : mode === 'long'
      ? 0.6 * crowd + 0.4 * transcriptNorm
      : 0.72 * crowd + 0.28 * transcriptNorm;
  const total = round(Math.min(99, Math.max(0, 20 + Math.pow(Math.min(1, blended), 0.9) * 79)), 1);

  const highlights: string[] = [];
  if (sig.viewerClips) highlights.push(`Clipped by ${sig.viewerClips} viewer${sig.viewerClips === 1 ? '' : 's'}`);
  if (stream.chatSurge >= 0.6) highlights.push('Chat exploded');
  if (sig.dominant) highlights.push(REACTION_HIGHLIGHT[sig.dominant] ?? 'Strong chat reaction');
  if (stream.clipRequests >= 0.66) highlights.push('Viewers asked to clip it');
  if (stream.streamerCall >= 0.5) highlights.push('Streamer called it');
  if (stream.voiceEnergy >= 0.6) highlights.push('Streamer at full volume');
  if (stream.screenAction >= 0.6) highlights.push('Big action on screen');
  if (stream.sustained >= 0.75) highlights.push('Chat kept going');
  if ((sig.watchInterest ?? 0) >= 0.7) highlights.push(sig.watchTag ? `AI saw: ${sig.watchTag}` : 'AI flagged it watching');
  if (stream.voiceTone >= 0.6) highlights.push('Screaming or laughing');
  if (stream.crowdConsensus >= 0.5) highlights.push('Chat typing in unison');
  for (const h of transcript.highlights) if (highlights.length < 4 && !highlights.includes(h)) highlights.push(h);

  return {
    total,
    factors: { ...transcript.factors, ...stream },
    highlights: highlights.slice(0, 4),
    weights: transcript.weights,
    version: STREAM_SCORER_VERSION,
  };
}

const REACTION_HIGHLIGHT: Record<string, string> = {
  laugh: 'Chat crying laughing',
  hype: 'Chat hyped (Pog)',
  shock: 'Chat shocked',
  fail: 'A fail chat felt',
  cringe: 'A cringe moment',
  wholesome: 'A wholesome moment',
  rage: 'Streamer lost it',
};

const REACTION_TITLE: Record<string, string> = {
  laugh: 'Chat could not stop laughing',
  hype: 'Chat went wild',
  shock: 'Nobody saw that coming',
  fail: 'It went so wrong',
  cringe: 'The most awkward moment of the stream',
  wholesome: 'Chat melted',
  rage: 'Pure rage',
};

function fallbackTitle(m: VodMoment, fromText: string, mode: VodMode): string {
  if (mode === 'long') return m.label ? `${m.label}${m.chapter && m.chapter !== m.label ? ` — ${m.chapter}` : ''}` : fromText || 'Stream highlight';
  const reaction = m.signals.dominant ? REACTION_TITLE[m.signals.dominant] : null;
  if (fromText && fromText.split(/\s+/).length >= 3) return fromText;
  if (reaction) return m.chapter ? `${reaction} (${m.chapter})` : reaction;
  return fromText || (m.chapter ? `${m.chapter} highlight` : 'Stream highlight');
}

function streamReason(m: VodMoment, mode: VodMode): string {
  if (mode === 'long') return `A self-contained stretch of the stream${m.label ? ` (${m.label})` : ''} with steady chat engagement.`;
  const parts: string[] = [];
  if (m.signals.chatZ >= 2) parts.push(`chat activity ${m.signals.chatZ.toFixed(1)}× its usual spread above normal`);
  if (m.signals.dominant) parts.push(`mostly ${m.signals.dominant} reactions`);
  if (m.signals.clipRequests) parts.push(`${m.signals.clipRequests} "clip it" message${m.signals.clipRequests === 1 ? '' : 's'}`);
  if (m.signals.audioZ >= 2 || (m.signals.onsetZ ?? 0) >= 2.5) parts.push('the streamer got loud');
  if (m.signals.viewerClips) parts.push(`${m.signals.viewerClips} viewer clip${m.signals.viewerClips === 1 ? '' : 's'} of it`);
  if ((m.signals.motionZ ?? 0) >= 2.5) parts.push('a burst of action on screen');
  if ((m.signals.camZ ?? 0) >= 2.5) parts.push('the streamer reacting on camera');
  return parts.length ? `Picked from the stream: ${parts.join(', ')}.` : 'Picked from the stream’s activity.';
}

function textBetween(lines: TranscriptLine[], start: number, end: number): string {
  return lines
    .filter((l) => l.end > start && l.start < end)
    .map((l) => l.text)
    .join(' ');
}

function overlap(a: { start: number; end: number }, b: { start: number; end: number }): number {
  const inter = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  return inter > 0 ? inter / Math.min(a.end - a.start, b.end - b.start) : 0;
}

const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
