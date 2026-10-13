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
import { resolveAIProvider } from '@/ai/registry';
import { buildLines, type TranscriptLine } from '@/ai/discovery';
import { judgeMoments, type MomentBrief, type MomentVerdict } from '@/ai/stream-judge';
import { scoreCandidate } from '@/ai/scoring';
import { buildDocumentFrequency, generateMetadata } from '@/ai/metadata';
import type { NicheDetection } from '@/ai/niche';
import type { ClipCandidate, ProcessingOptions, ScoreBreakdown, TranscriptSegmentData } from '@/types';
import type { EnergyEnvelope } from '@/video/audio-energy';
import { windowActionStrength } from '@/ai/action';
import { fromVodTime, sectionAt } from './sections';
import { isTalkCategory } from './probe';
import type { VodMode, VodMoment, VodSection, VodState } from './types';

export const STREAM_SCORER_VERSION = 'stream-v2';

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
}


export async function analyzeStream(input: StreamAnalyzeInput): Promise<StreamAnalyzeResult> {
  const { state, segments, minSec, maxSec } = input;
  const mode = state.mode;
  const moments = state.moments;
  const lines = buildLines(segments);

  // --- 1. Each moment, placed in the joined file and fitted to speech ------
  const placed = moments
    .map((m) => placeMoment(m, state.sections, lines, { minSec, maxSec, mode }))
    .filter((p): p is PlacedMoment => p !== null);
  input.onProgress?.(0.15);

  // --- 2. The AI's verdict ---------------------------------------------------
  const { provider } = resolveAIProvider();
  let verdicts = new Map<string, MomentVerdict>();
  let llmRefined = false;
  if (provider.id !== 'heuristic' && placed.some((p) => p.brief.lines.length)) {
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
    const window = verdict ? applyVerdict(p, verdict, { minSec, maxSec, mode }) : { start: p.start, end: p.end };
    return buildCandidate(p, window, verdict, {
      lines,
      segments,
      df,
      count: placed.length,
      input,
    });
  });

  // --- 4. Selection ----------------------------------------------------------
  const ranked = [...candidates].sort((a, b) => b.c.score.total - a.c.score.total);
  const selected: ClipCandidate[] = [];
  const rejected: StreamAnalyzeResult['rejected'] = [];
  // A "drop" from the AI is honoured — unless honouring every one would leave
  // far fewer clips than asked for, in which case the best of the dropped
  // fill in. The user asked for clips; the AI's doubts are in the reason.
  const floor = mode === 'long' ? 1 : Math.ceil(input.target / 2);
  const kept = ranked.filter((r) => r.verdict?.keep !== false);
  const dropped = ranked.filter((r) => r.verdict?.keep === false);
  for (const r of [...kept, ...dropped]) {
    const fill = r.verdict?.keep === false;
    if (selected.length >= input.target || (fill && selected.length >= floor)) {
      rejected.push({ candidate: r.c, reason: fill ? 'The AI judged it not worth a clip.' : 'Below the cut.' });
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
}

function placeMoment(
  moment: VodMoment,
  sections: VodSection[],
  lines: TranscriptLine[],
  opts: { minSec: number; maxSec: number; mode: VodMode },
): PlacedMoment | null {
  const peak = fromVodTime(sections, moment.peak) ?? fromVodTime(sections, (moment.start + moment.end) / 2);
  if (peak === null) return null;
  const section = sectionAt(sections, peak);
  if (!section) return null;
  const start = Math.max(section.start, fromVodTime(sections, moment.start) ?? section.start);
  const end = Math.min(section.end, fromVodTime(sections, moment.end) ?? section.end);

  const inSection = lines.filter((l) => l.start >= section.start - 0.01 && l.end <= section.end + 0.01);
  const snapped = snapToSpeech(start, end, peak, inSection, { ...opts, section });

  // What the AI reads: Shorts get the minutes around the peak; a long period
  // gets its edges in full and its middle sampled, so an hour of talk still
  // fits a local model's context.
  const briefLines =
    opts.mode === 'long'
      ? sampleLong(inSection.filter((l) => l.end > start - 30 && l.start < end + 30))
      : inSection.filter((l) => l.end > peak - 150 && l.start < peak + 70);
  const ids = briefLines.map((l, i) => ({ ...l, id: i }));
  let peakLine = ids.findIndex((l) => l.end >= peak);
  if (peakLine < 0) peakLine = ids.length - 1;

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
    },
  };
}

function sampleLong(lines: TranscriptLine[]): TranscriptLine[] {
  if (lines.length <= 160) return lines;
  const head = lines.slice(0, 40);
  const tail = lines.slice(-40);
  const middle = lines.slice(40, -40);
  const step = Math.ceil(middle.length / 80);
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
  const score = streamScore(p.moment, transcriptScore, verdict, input.state.mode, streamerCallStrength(nearPeak));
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
      reason: verdict?.reason || streamReason(p.moment, input.state.mode),
      transcript: text,
      hashtags: verdict?.hashtags.length ? verdict.hashtags : meta.hashtags,
      keywords: meta.keywords,
      score,
      segmentIndices: windowSegments.map((s) => s.index),
      thumbnailTime: round(Math.min(window.end - 0.5, Math.max(window.start + 0.5, p.peak - 1))),
      origin: 'stream',
    },
  };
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
): ScoreBreakdown {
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
    ...(verdict ? { aiVerdict: round(verdict.score, 4) } : {}),
  };
  const transcriptNorm = Math.max(0, (transcript.total - 20) / 79);
  let crowd =
    0.42 * m.strength +
    0.13 * stream.chatReaction +
    0.08 * stream.clipRequests +
    0.08 * stream.voiceEnergy +
    0.11 * Math.max(stream.chatSurge, stream.crowdConsensus) +
    0.1 * stream.viewerClips +
    0.05 * stream.streamerCall +
    0.03 * stream.screenAction;
  // Mostly alerts and raid spam: the crowd was cheering the channel, not this.
  crowd *= 1 - 0.6 * Math.min(1, Math.max(0, ((sig.noiseShare ?? 0) - 0.2) / 0.5));
  // Viewers clipping it, or the streamer calling it, is worth something even
  // when chat was slow — a small chat can still have a great moment.
  crowd = Math.max(crowd, 0.55 * stream.viewerClips, 0.35 * stream.streamerCall);
  const blended = verdict
    ? 0.45 * crowd + 0.35 * verdict.score + 0.2 * transcriptNorm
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
};

const REACTION_TITLE: Record<string, string> = {
  laugh: 'Chat could not stop laughing',
  hype: 'Chat went wild',
  shock: 'Nobody saw that coming',
  fail: 'It went so wrong',
  cringe: 'The most awkward moment of the stream',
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
