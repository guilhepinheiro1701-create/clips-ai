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
  type TranscriptSegmentData,
} from '@/types';
import { clamp, round } from '@/lib/utils';
import {
  EMOTION_WORDS,
  HOOK_MARKERS,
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
  startsAbruptly,
  tokenize,
} from './linguistics';

// v2 added the audio-derived `action` factor, which changes what a total means.
export const SCORER_VERSION = 'v2';

/**
 * Factors an LLM cannot judge, because they are measured off the audio and the
 * LLM only ever sees text. Blending a guess into a measurement would make the
 * measurement worse, so these are never sent out and never blended back in.
 */
export const AUDIO_ONLY_FACTORS = new Set<ScoreFactor>(['action']);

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

// ---------------------------------------------------------------------------
// Individual factors — each returns 0..1
// ---------------------------------------------------------------------------

function scoreHook(input: ScoreInput): number {
  const opening = firstWords(input.text, 18);
  const markerHits = countMarkers(opening, HOOK_MARKERS);
  const question = /\?/.test(input.text.slice(0, 160)) ? 1 : 0;
  const number = /\b\d+\b/.test(opening) ? 0.6 : 0;
  const secondPerson = /\b(you|your|você|seu|sua)\b/.test(opening) ? 0.5 : 0;
  const abrupt = startsAbruptly(input.text) ? -0.45 : 0.15;

  const raw = saturate(markerHits, 1.0) * 0.55 + question * 0.2 + number * 0.1 + secondPerson * 0.15 + abrupt;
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
  const danglingRef = /\b(this|that|these|those|it|he|she|they|isso|isso a[ií]|ele|ela)\b/i.test(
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
  // Shorter clips retain better, with diminishing returns below ~25s.
  const lengthScore = duration <= 0 ? 0 : clamp(1.25 - duration / 110, 0.15, 1);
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
  return clamp(saturate(hits, 1.4) * 0.7 + closed + 0.15, 0, 1);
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
    const hint = AUDIO_ONLY_FACTORS.has(f) ? undefined : input.llmHints?.[f];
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
  if (!highlights.length) highlights.push('Balanced moment');

  return { total, factors, highlights, weights: w, version: SCORER_VERSION };
}

/** Sort helper used across the app so ordering is consistent everywhere. */
export function byScoreDesc<T extends { score: { total: number } }>(a: T, b: T): number {
  return b.score.total - a.score.total;
}
