/**
 * Virality scoring.
 *
 * Every candidate window gets 13 independent 0-1 factor scores which are then
 * combined with configurable weights into a 0-100 headline number. The factors
 * are deliberately explainable: the UI shows the same bullet points the scorer
 * derived them from ("Strong hook", "Clear payoff", ...).
 *
 * Nothing here is random. Same input, same score — which is what makes the
 * scorer testable and what lets us diff the effect of a weight change.
 */
import {
  DEFAULT_SCORE_WEIGHTS,
  SCORE_FACTORS,
  type ScoreBreakdown,
  type ScoreFactor,
  type ScoreWeights,
  type Scene,
  type TranscriptSegmentData,
} from '@/types';
import { clamp, round } from '@/lib/utils';
import {
  EMOTION_WORDS,
  HOOK_MARKERS,
  HOT_TAKE_MARKERS,
  QUOTE_MARKERS,
  INFO_MARKERS,
  PAYOFF_WORDS,
  SURPRISE_WORDS,
  TOPIC_SHIFT_WORDS,
  countMarkers,
  endsAbruptly,
  fillerRatio,
  lexicalDiversity,
  sentenceSplit,
  speechRate,
  isShowTalk,
  startsAbruptly,
  stripLeadIn,
  tokenize,
} from './linguistics';

// v2 added the audio-derived `action` factor; v3 the quotable line, the
// back-and-forth, strong opinions and visual pace; v4 the short-form study
// (vault: "Estudo algoritmo Shorts TikTok Reels"): dead air before the first
// word hurts the hook, retention peaks at 20-40 s, and a clip that runs into
// the next question or topic loses its payoff.
export const SCORER_VERSION = 'v5';

/**
 * Factors an LLM cannot judge, because they are measured off the audio, the
 * picture or the speaker turns, and the LLM only ever sees text. Blending a
 * guess into a measurement would make it worse, so these are never sent out
 * and never blended back in.
 */
export const MEASURED_FACTORS = new Set<ScoreFactor>(['action', 'exchange', 'visualPace']);

export interface ScoreInput {
  /** Full text of the candidate window. */
  text: string;
  /** Segments the window covers, used for pacing and speaker signals. */
  segments: TranscriptSegmentData[];
  start: number;
  end: number;
  /** Whole-video duration, used for positional priors. */
  videoDurationSec: number;
  /** Mean confidence of the underlying transcription, 0-1. */
  transcriptionConfidence?: number;
  /** Distance in seconds from the nearest detected scene boundary. */
  sceneAlignmentSec?: number;
  /** Number of distinct speakers in the window. */
  speakerCount?: number;
  /** Optional per-factor hints from an LLM pass, 0-1. Averaged with heuristics. */
  llmHints?: Partial<Record<ScoreFactor, number>>;
  /** Mean normalised loudness across the window, 0-1, when audio was sampled. */
  actionStrength?: number;
  /** Prominence of the loudness peak this window was built around, if any. */
  peakStrength?: number;
  /** Scene boundaries of the whole video, when they were detected. */
  scenes?: Scene[];
}

/** Saturating curve: 0 hits -> 0, 1 hit -> ~0.55, 3+ hits -> ~0.9. */
function saturate(count: number, k = 1.2): number {
  if (count <= 0) return 0;
  return 1 - Math.exp(-count / k);
}

function firstWords(text: string, n: number): string {
  return tokenize(text).slice(0, n).join(' ');
}

function lastWords(text: string, n: number): string {
  const t = tokenize(text);
  return t.slice(Math.max(0, t.length - n)).join(' ');
}

/** Phrases that open the next segment of a show: a clip ending on them spills over. */
const NEXT_TOPIC_MARKERS = [
  'próxima pergunta', 'proxima pergunta', 'vamos pra próxima', 'vamos para a próxima',
  'vamos pro próximo', 'vamos para o próximo', 'próximo nível', 'vamos pro nível',
  'pergunta número', 'mudando de assunto', 'next question', 'moving on', 'next level',
];

/** True when the clip's last words already start the next question or topic. */
export function endsIntoNextTopic(text: string): boolean {
  return countMarkers(lastWords(text, 25), NEXT_TOPIC_MARKERS) > 0;
}

/** Seconds of silence between the window start and its first spoken word. */
function leadSilence(input: ScoreInput): number {
  const first = input.segments.find((s) => s.end > input.start);
  return first ? Math.max(0, first.start - input.start) : 0;
}

/**
 * Length fit for short-form feeds: best between 15 and 40 s (half of the
 * winners in the owner's championships run 30 s or less), gentle below,
 * dropping after 45 s (people swipe before a long payoff).
 */
export function lengthFit(duration: number): number {
  if (duration <= 0) return 0;
  if (duration < 15) return clamp(0.55 + (duration / 15) * 0.45, 0, 1);
  if (duration <= 40) return 1;
  if (duration <= 45) return 1 - ((duration - 40) / 5) * 0.1;
  return clamp(0.9 - (duration - 45) / 50, 0.15, 0.9);
}

// ---------------------------------------------------------------------------
// Individual factors — each returns 0..1
// ---------------------------------------------------------------------------

function scoreHook(input: ScoreInput): number {
  // Judged on what the clip will open with once its lead-in ("so, um,
  // então") is cut away — see skipLeadIn in edges.ts.
  const text = stripLeadIn(input.text);
  const opening = firstWords(text, 18);
  const markerHits = countMarkers(opening, HOOK_MARKERS);
  const question = /\?/.test(text.slice(0, 160)) ? 1 : 0;
  const number = /\b\d+\b/.test(opening) ? 0.6 : 0;
  const secondPerson = /\b(you|your|você|seu|sua)\b/.test(opening) ? 0.5 : 0;
  const abrupt = startsAbruptly(text) ? -0.45 : 0.15;
  const greeting = isShowTalk(sentenceSplit(text)[0] ?? '') ? -0.4 : 0;
  // The first 1-2 s decide the swipe: silence before the first word costs.
  const lead = leadSilence(input);
  const deadAir = lead > 0.5 ? -clamp((lead - 0.5) / 2, 0, 0.35) : 0;

  const raw =
    saturate(markerHits, 1.0) * 0.55 + question * 0.2 + number * 0.1 + secondPerson * 0.15 + abrupt + greeting + deadAir;
  return clamp(raw, 0, 1);
}

function scoreClarity(input: ScoreInput): number {
  const filler = fillerRatio(input.text);
  const sentences = sentenceSplit(input.text);
  const words = tokenize(input.text).length;
  const avgSentence = sentences.length ? words / sentences.length : words;
  // 8-22 words per sentence reads as conversational and clear.
  const lengthFit = avgSentence <= 0 ? 0 : 1 - clamp(Math.abs(avgSentence - 15) / 20, 0, 1);
  const confidence = input.transcriptionConfidence ?? 0.85;

  return clamp(lengthFit * 0.45 + (1 - filler * 3) * 0.35 + confidence * 0.2, 0, 1);
}

function scoreContext(input: ScoreInput): number {
  // A clip has context when it does not open on a dangling reference.
  const opening = input.text.slice(0, 200);
  const danglingRef = /\b(this|that|these|those|it|he|she|they|isso|isso a[ií]|nisso|disso|ele|ela|eles|elas|dele|dela)\b/i.test(
    firstWords(opening, 6),
  )
    ? -0.35
    : 0.25;
  const namedEntity = /\b[A-Z][a-z]{2,}\b/.test(input.text.slice(0, 300)) ? 0.2 : 0;
  const defines = countMarkers(input.text, ['is a', 'means', 'called', 'what i do', 'my name', 'we build', 'é um', 'significa', 'chamado']);
  const wordCount = tokenize(input.text).length;
  const enough = clamp(wordCount / 90, 0, 1) * 0.35;

  return clamp(0.35 + danglingRef + namedEntity + saturate(defines) * 0.2 + enough, 0, 1);
}

function scoreEmotion(input: ScoreInput): number {
  const hits = countMarkers(input.text, EMOTION_WORDS);
  const exclam = (input.text.match(/!/g) ?? []).length;
  const words = Math.max(1, tokenize(input.text).length);
  const density = hits / (words / 60); // hits per ~60 words
  return clamp(saturate(density, 1.4) * 0.75 + saturate(exclam, 2) * 0.25, 0, 1);
}

function scoreSurprise(input: ScoreInput): number {
  const hits = countMarkers(input.text, SURPRISE_WORDS);
  const negationFlip = countMarkers(input.text, ['not what', 'never expected', 'no one', 'nobody', 'ninguém', 'nunca']);
  return clamp(saturate(hits, 1.1) * 0.7 + saturate(negationFlip, 1.5) * 0.3, 0, 1);
}

function scoreInformation(input: ScoreInput): number {
  const hits = countMarkers(input.text, INFO_MARKERS);
  const numbers = (input.text.match(/\b\d[\d.,]*\b/g) ?? []).length;
  const diversity = lexicalDiversity(input.text);
  const words = Math.max(1, tokenize(input.text).length);
  const density = (hits + numbers * 0.6) / (words / 60);
  return clamp(saturate(density, 1.6) * 0.6 + clamp(diversity * 1.6, 0, 1) * 0.4, 0, 1);
}

function scoreStorytelling(input: ScoreInput): number {
  const pastTense = (input.text.match(/\b\w+ed\b/g) ?? []).length;
  const firstPerson = (input.text.match(/\b(i|my|me|we|our|eu|meu|minha|n[oó]s)\b/gi) ?? []).length;
  const temporal = countMarkers(input.text, [
    'when i', 'one day', 'at first', 'and then', 'after that', 'years ago', 'back when',
    'quando eu', 'um dia', 'no começo', 'depois disso', 'anos atrás',
  ]);
  const words = Math.max(1, tokenize(input.text).length);
  const density = (pastTense * 0.4 + firstPerson * 0.5 + temporal * 2) / (words / 60);
  return clamp(saturate(density, 2.2), 0, 1);
}

function scoreTopicShift(input: ScoreInput): number {
  // A clip that *begins* right at a topic shift is well-bounded.
  const opening = input.text.slice(0, 140);
  const openingShift = countMarkers(opening, TOPIC_SHIFT_WORDS);
  const sceneAlign = input.sceneAlignmentSec;
  const sceneScore = sceneAlign === undefined ? 0.4 : clamp(1 - sceneAlign / 4, 0, 1);
  return clamp(saturate(openingShift, 0.8) * 0.5 + sceneScore * 0.5, 0, 1);
}

function scoreSpeechIntensity(input: ScoreInput): number {
  const duration = Math.max(0.001, input.end - input.start);
  const rate = speechRate(input.text, duration);
  // 2.2-3.6 words/sec is energetic conversational delivery.
  const rateFit = 1 - clamp(Math.abs(rate - 2.9) / 2.2, 0, 1);

  // Dead air: gaps between consecutive segments.
  let gap = 0;
  for (let i = 1; i < input.segments.length; i++) {
    gap += Math.max(0, input.segments[i].start - input.segments[i - 1].end);
  }
  const density = 1 - clamp(gap / duration, 0, 1);

  return clamp(rateFit * 0.6 + density * 0.4, 0, 1);
}

function scoreRetention(input: ScoreInput): number {
  const duration = input.end - input.start;
  const lengthScore = lengthFit(duration);
  const hook = scoreHook(input);
  const emotion = scoreEmotion(input);
  const questionMarks = (input.text.match(/\?/g) ?? []).length;
  const curiosity = saturate(questionMarks, 1.5) * 0.2;
  return clamp(lengthScore * 0.4 + hook * 0.25 + emotion * 0.2 + curiosity + 0.05, 0, 1);
}

function scorePayoff(input: ScoreInput): number {
  const tail = lastWords(input.text, 30);
  const hits = countMarkers(tail, PAYOFF_WORDS) * 2 + countMarkers(input.text, PAYOFF_WORDS);
  const closed = endsAbruptly(input.text) ? -0.3 : 0.3;
  const spills = endsIntoNextTopic(input.text) ? -0.35 : 0;
  return clamp(saturate(hits, 1.4) * 0.7 + closed + spills + 0.15, 0, 1);
}

function scoreSelfContained(input: ScoreInput): number {
  const abruptStart = startsAbruptly(input.text) ? 0 : 1;
  const abruptEnd = endsAbruptly(input.text) ? 0 : 1;
  const sentences = sentenceSplit(input.text).length;
  const enoughSentences = clamp(sentences / 4, 0, 1);
  const speakerPenalty = (input.speakerCount ?? 1) > 3 ? 0.75 : 1;
  return clamp((abruptStart * 0.35 + abruptEnd * 0.35 + enoughSentences * 0.3) * speakerPenalty, 0, 1);
}

function scoreCleanliness(input: ScoreInput): number {
  const filler = fillerRatio(input.text);
  const confidence = input.transcriptionConfidence ?? 0.85;
  const inaudible = countMarkers(input.text, ['[inaudible]', '(inaudible)', '[?]', 'xxx', '...uh']);
  const words = tokenize(input.text).length;
  const tooSparse = words < 20 ? 0.4 : 1;
  return clamp((1 - filler * 2.5) * 0.45 + confidence * 0.45 - saturate(inaudible) * 0.4 + 0.1, 0, 1) * tooSparse;
}

/**
 * How much is happening, measured off the audio.
 *
 * Without a sampled envelope this has to return a neutral value rather than 0:
 * scoring it as "no action" would penalise every candidate in a pipeline run
 * that never sampled the audio at all, quietly reshuffling ordinary videos.
 */
function scoreAction(input: ScoreInput): number {
  const sustained = input.actionStrength;
  if (sustained === undefined && input.peakStrength === undefined) return 0.5;

  // A sharp peak is worth more than a uniformly loud stretch, but a stretch
  // that is loud throughout is what carries a long fight.
  const peak = clamp(input.peakStrength ?? 0, 0, 1);
  const level = clamp(sustained ?? 0, 0, 1);
  return clamp(peak * 0.6 + level * 0.55, 0, 1);
}

/**
 * The single most quotable sentence: short enough for on-screen text, built
 * like a claim ("the secret is…", "it's not X, it's Y", "you never…"). A
 * clip with one line people repeat travels further than an evenly good one.
 */
function scoreQuotable(input: ScoreInput): number {
  let best = 0;
  for (const sentence of sentenceSplit(input.text)) {
    const n = tokenize(sentence).length;
    if (n < 4 || n > 24) continue;
    const lower = sentence.toLowerCase();
    const lengthFit = 1 - clamp(Math.abs(n - 11) / 13, 0, 1);
    const markers = saturate(countMarkers(lower, QUOTE_MARKERS), 0.8);
    const contrast = /\b(not|isn'?t|instead|rather than|n[aã]o [eé]|mas sim|em vez de|no es)\b/i.test(sentence) ? 0.18 : 0;
    const absolute = /\b(always|never|everyone|nobody|nothing|everything|sempre|nunca|todo mundo|ningu[eé]m|nada|tudo|siempre|nadie)\b/i.test(sentence) ? 0.15 : 0;
    const direct = /\b(you|your|voc[eê]|t[uú])\b/i.test(sentence) ? 0.1 : 0;
    best = Math.max(best, lengthFit * 0.4 + markers * 0.35 + contrast + absolute + direct);
  }
  return clamp(best, 0, 1);
}

/**
 * Two (or three) people sparring: turns that come quickly, questions one
 * asks and another answers. A monologue is neither good nor bad here, so it
 * sits at a neutral value instead of being marked down.
 */
function scoreExchange(input: ScoreInput): number {
  const segs = input.segments;
  const speakers = new Set(segs.map((s) => s.speaker).filter(Boolean));
  if (speakers.size < 2 || segs.length < 3) return 0.45;
  let turns = 0;
  let answered = 0;
  for (let i = 1; i < segs.length; i++) {
    if (segs[i].speaker !== segs[i - 1].speaker) {
      turns++;
      if (/\?\s*$/.test(segs[i - 1].text)) answered++;
    }
  }
  const minutes = Math.max(0.25, (input.end - input.start) / 60);
  const perMinute = turns / minutes;
  // 3-10 turns a minute is a conversation; more is crosstalk.
  const pace = perMinute < 3 ? perMinute / 3 : perMinute <= 10 ? 1 : clamp(1 - (perMinute - 10) / 15, 0.4, 1);
  const crowd = speakers.size > 3 ? 0.7 : 1;
  return clamp((0.35 + pace * 0.45 + saturate(answered, 1.5) * 0.25) * crowd, 0, 1);
}

/** A contestable opinion stated plainly — what gets people commenting. */
function scoreHotTake(input: ScoreInput): number {
  const lower = input.text.toLowerCase();
  const hits = countMarkers(lower, HOT_TAKE_MARKERS);
  const stance = countMarkers(lower, ['i think', 'i believe', 'in my opinion', 'eu acho', 'eu penso', 'na minha opinião', 'creo que', 'para mí']);
  const emphatic = (input.text.match(/\b(literally|absolutely|completely|totally|literalmente|absolutamente|totalmente)\b/gi) ?? []).length;
  return clamp(saturate(hits, 1.1) * 0.7 + saturate(stance, 2) * 0.15 + saturate(emphatic, 2) * 0.15, 0, 1);
}

/**
 * Cuts per minute inside the window, from the detected scenes. Unknown
 * (no scene detection) is neutral; a single static shot is a little below
 * neutral; a steady rhythm of cuts is best; a strobe of them is not.
 */
function scoreVisualPace(input: ScoreInput): number {
  if (!input.scenes?.length) return 0.5;
  const cuts = input.scenes.filter((s) => s.start > input.start + 0.5 && s.start < input.end - 0.5 && s.score >= 0.3).length;
  const perMinute = cuts / Math.max(0.25, (input.end - input.start) / 60);
  if (perMinute === 0) return 0.38;
  if (perMinute < 4) return 0.45 + (perMinute / 4) * 0.45;
  if (perMinute <= 16) return 0.95;
  return clamp(0.95 - (perMinute - 16) / 40, 0.55, 0.95);
}

const FACTOR_FNS: Record<ScoreFactor, (input: ScoreInput) => number> = {
  hook: scoreHook,
  clarity: scoreClarity,
  context: scoreContext,
  emotion: scoreEmotion,
  surprise: scoreSurprise,
  information: scoreInformation,
  storytelling: scoreStorytelling,
  topicShift: scoreTopicShift,
  speechIntensity: scoreSpeechIntensity,
  retention: scoreRetention,
  payoff: scorePayoff,
  selfContained: scoreSelfContained,
  cleanliness: scoreCleanliness,
  action: scoreAction,
  quotable: scoreQuotable,
  exchange: scoreExchange,
  hotTake: scoreHotTake,
  visualPace: scoreVisualPace,
};

/** Thresholds above which a factor earns a bullet point in the UI. */
const HIGHLIGHT_RULES: Array<{ factor: ScoreFactor; min: number; label: string }> = [
  { factor: 'hook', min: 0.62, label: 'Strong hook' },
  { factor: 'emotion', min: 0.6, label: 'High emotional intensity' },
  { factor: 'payoff', min: 0.62, label: 'Clear payoff' },
  { factor: 'selfContained', min: 0.7, label: 'Self-contained context' },
  { factor: 'surprise', min: 0.55, label: 'Counter-intuitive moment' },
  { factor: 'information', min: 0.6, label: 'Dense, concrete information' },
  { factor: 'storytelling', min: 0.55, label: 'Personal story' },
  { factor: 'retention', min: 0.68, label: 'High retention potential' },
  { factor: 'clarity', min: 0.7, label: 'Clear delivery' },
  { factor: 'speechIntensity', min: 0.68, label: 'Energetic pacing' },
  { factor: 'topicShift', min: 0.7, label: 'Clean topic boundary' },
  { factor: 'action', min: 0.7, label: 'Intense action moment' },
  { factor: 'quotable', min: 0.72, label: 'Quotable line' },
  { factor: 'hotTake', min: 0.6, label: 'Strong opinion' },
  { factor: 'exchange', min: 0.75, label: 'Lively back-and-forth' },
  { factor: 'visualPace', min: 0.9, label: 'Fast visual pace' },
];

/** Weaknesses worth telling the user about. */
const WARNING_RULES: Array<{ factor: ScoreFactor; max: number; label: string }> = [
  { factor: 'selfContained', max: 0.3, label: 'Starts or ends mid-thought' },
  { factor: 'cleanliness', max: 0.35, label: 'Noisy or low-confidence audio' },
  { factor: 'context', max: 0.3, label: 'Missing setup context' },
];

export function normalizeWeights(weights: Partial<ScoreWeights> | null | undefined): ScoreWeights {
  const merged = { ...DEFAULT_SCORE_WEIGHTS, ...(weights ?? {}) };
  const out = {} as ScoreWeights;
  for (const f of SCORE_FACTORS) {
    const v = Number(merged[f]);
    out[f] = Number.isFinite(v) && v >= 0 ? v : DEFAULT_SCORE_WEIGHTS[f];
  }
  // Guard against an all-zero weight vector.
  if (SCORE_FACTORS.every((f) => out[f] === 0)) return { ...DEFAULT_SCORE_WEIGHTS };
  return out;
}

export function scoreCandidate(input: ScoreInput, weights?: Partial<ScoreWeights>): ScoreBreakdown {
  const w = normalizeWeights(weights);
  const factors = {} as Record<ScoreFactor, number>;

  for (const f of SCORE_FACTORS) {
    let value = clamp(FACTOR_FNS[f](input), 0, 1);
    const hint = MEASURED_FACTORS.has(f) ? undefined : input.llmHints?.[f];
    if (typeof hint === 'number' && Number.isFinite(hint)) {
      // Blend: the LLM refines, the heuristic anchors.
      value = clamp(value * 0.45 + clamp(hint, 0, 1) * 0.55, 0, 1);
    }
    factors[f] = round(value, 4);
  }

  let weighted = 0;
  let totalWeight = 0;
  for (const f of SCORE_FACTORS) {
    weighted += factors[f] * w[f];
    totalWeight += w[f];
  }
  const normalized = totalWeight > 0 ? weighted / totalWeight : 0;

  // Map 0-1 onto a 20-99 display range: a 0 score is never shown, and a
  // perfect 100 would over-promise. The curve slightly expands the middle.
  const shaped = Math.pow(normalized, 0.92);
  const total = round(clamp(20 + shaped * 79, 0, 99), 1);

  const highlights: string[] = [];
  for (const rule of HIGHLIGHT_RULES) {
    if (factors[rule.factor] >= rule.min) highlights.push(rule.label);
    if (highlights.length >= 4) break;
  }
  if (highlights.length < 2) {
    for (const rule of WARNING_RULES) {
      if (factors[rule.factor] <= rule.max) highlights.push(rule.label);
      if (highlights.length >= 3) break;
    }
  }
  if (endsIntoNextTopic(input.text)) highlights.push('Ends into the next topic');
  if (!highlights.length) highlights.push('Balanced moment');

  return { total, factors, highlights, weights: w, version: SCORER_VERSION };
}

/** Sort helper used across the app so ordering is consistent everywhere. */
export function byScoreDesc<T extends { score: { total: number } }>(a: T, b: T): number {
  return b.score.total - a.score.total;
}
