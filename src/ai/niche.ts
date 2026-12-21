/**
 * What kind of video is this, and what should that change?
 *
 * A podcast and a gameplay recording want opposite treatment. The podcast's
 * best moments are complete thoughts, so clips run long, the framing sits
 * still on whoever is talking, and a clip that starts mid-sentence is useless.
 * Gameplay is the reverse: the moment *is* the reaction, clips are short, and
 * framing that lags the action misses the thing worth watching.
 *
 * Until now `focus` only picked hashtags. This detects the niche from what the
 * pipeline already extracted — no extra model, no extra pass — and turns it
 * into concrete adjustments: scoring weights, clip length, and how hard the
 * reframer chases the subject.
 *
 * Detection combines two kinds of evidence, because neither is enough alone.
 * Vocabulary alone mistakes a podcast *about* games for gameplay; structure
 * alone cannot tell a lecture from an interview. Both must agree before the
 * result is confident enough to act on.
 */
import type { ScoreWeights } from '@/types';
import type { ZoomStyle } from './zoom';

export const NICHES = [
  'gameplay',
  'podcast',
  'interview',
  'education',
  'motivation',
  'product',
  'vlog',
] as const;

export type Niche = (typeof NICHES)[number];

export interface NicheSignals {
  transcript: string;
  durationSec: number;
  /** Distinct speakers found by diarisation. 0 when unknown. */
  speakerCount: number;
  /** Hard cuts per minute in the source. */
  sceneChangesPerMin: number;
  /** 0-1, how much of the runtime carries speech. */
  speechRatio: number;
  wordsPerMinute: number;
}

export interface NicheDetection {
  niche: Niche | 'unknown';
  /** 0-1. Below CONFIDENCE_FLOOR nothing is applied. */
  confidence: number;
  scores: Record<Niche, number>;
  /** Plain-language evidence, shown in the UI so the choice is not a black box. */
  reasons: string[];
}

/**
 * Below this the winner is not clearly ahead of the runner-up, and guessing
 * would change someone's clips for no good reason.
 */
export const CONFIDENCE_FLOOR = 0.18;

/**
 * Niches that are near-synonyms in practice: their profiles differ only
 * slightly, so mistaking one for the other costs the user almost nothing.
 */
const FAMILIES: Niche[][] = [['podcast', 'interview']];

/**
 * Vocabulary, Portuguese and English together.
 *
 * Deliberately words that describe the *format*, not the topic: "inscreva-se"
 * is a vlog marker whatever the vlog is about, while "futebol" says nothing
 * about how the video is shot.
 */
const LEXICON: Record<Niche, string[]> = {
  gameplay: [
    'boss', 'level', 'fase', 'respawn', 'spawn', 'loot', 'nerf', 'buff', 'lobby',
    'headshot', 'clutch', 'rank', 'ranked', 'patch', 'build', 'mob', 'raid',
    'speedrun', 'hitbox', 'cooldown', 'mana', 'xp', 'checkpoint', 'campeonato',
    'partida', 'jogador', 'jogando', 'game', 'gameplay', 'wipe', 'kill',
  ],
  podcast: [
    'episódio', 'episode', 'convidado', 'guest', 'bem-vindos', 'welcome back',
    'nosso podcast', 'this podcast', 'patrocinador', 'sponsor', 'corta',
    'plateia', 'pauta', 'papo', 'bate-papo', 'cara,', 'exatamente', 'pois é',
  ],
  interview: [
    'me conta', 'tell me', 'como foi', 'what was it like', 'você acha',
    'do you think', 'pergunta', 'question', 'sua trajetória', 'your career',
    'quando você', 'when you', 'por que você', 'why did you',
  ],
  education: [
    'por exemplo', 'for example', 'primeiro passo', 'first step', 'isso significa',
    'that means', 'explicando', 'let me explain', 'conceito', 'concept',
    'aprender', 'learn', 'aula', 'lesson', 'tutorial', 'passo a passo',
    'step by step', 'resumindo', 'in summary', 'a diferença entre',
  ],
  motivation: [
    'você precisa', 'you need to', 'comece hoje', 'start today', 'desistir',
    'give up', 'disciplina', 'discipline', 'mentalidade', 'mindset', 'foco',
    'sonho', 'dream', 'sua vida', 'your life', 'acredite', 'believe',
    'não desista', "don't quit", 'levante', 'ninguém vai',
  ],
  product: [
    'preço', 'price', 'comprar', 'buy', 'desconto', 'discount', 'link na',
    'link in', 'lançamento', 'launch', 'recurso', 'feature', 'plano', 'plan',
    'assinatura', 'subscription', 'vale a pena', 'worth it', 'unboxing',
    'review', 'garantia', 'frete',
  ],
  vlog: [
    'inscreva-se', 'subscribe', 'bom dia', 'good morning', 'hoje eu', 'today i',
    'vem comigo', 'come with me', 'meu dia', 'my day', 'gente,', 'guys,',
    'no vlog', 'câmera', 'gravando',
  ],
};

/** Structural evidence, scored independently of any word that was said. */
function structuralScores(signals: NicheSignals): { scores: Record<Niche, number>; reasons: string[] } {
  const scores = blankScores();
  const reasons: string[] = [];
  const { speakerCount, sceneChangesPerMin, durationSec, speechRatio, wordsPerMinute } = signals;

  // Two or three people talking for a long time is the podcast/interview shape.
  if (speakerCount >= 2) {
    const longForm = durationSec > 12 * 60;
    scores.podcast += longForm ? 0.9 : 0.5;
    scores.interview += 0.7;
    reasons.push(`${speakerCount} speakers detected`);
    if (longForm) reasons.push(`runs ${Math.round(durationSec / 60)} minutes`);
  } else if (speakerCount === 1) {
    scores.motivation += 0.35;
    scores.education += 0.35;
    scores.vlog += 0.3;
    scores.gameplay += 0.3;
    reasons.push('a single speaker');
  }

  // A locked-off camera barely cuts; gameplay and vlogs cut constantly.
  if (sceneChangesPerMin >= 8) {
    scores.gameplay += 0.7;
    scores.vlog += 0.5;
    scores.podcast -= 0.5;
    scores.interview -= 0.4;
    reasons.push(`${sceneChangesPerMin.toFixed(0)} cuts per minute`);
  } else if (sceneChangesPerMin <= 2) {
    scores.podcast += 0.5;
    scores.interview += 0.4;
    scores.education += 0.3;
    reasons.push('a mostly static camera');
  }

  // Gameplay has long stretches of play with no commentary; a podcast is
  // wall-to-wall talking.
  if (speechRatio > 0 && speechRatio < 0.55) {
    scores.gameplay += 0.5;
    reasons.push('long stretches without speech');
  } else if (speechRatio >= 0.85) {
    scores.podcast += 0.4;
    scores.interview += 0.3;
    reasons.push('almost continuous speech');
  }

  // Delivery speed separates a hyped edit from a conversation.
  if (wordsPerMinute >= 175) {
    scores.motivation += 0.3;
    scores.vlog += 0.2;
  } else if (wordsPerMinute > 0 && wordsPerMinute <= 120) {
    scores.education += 0.25;
    scores.podcast += 0.2;
  }

  return { scores, reasons };
}

function blankScores(): Record<Niche, number> {
  return Object.fromEntries(NICHES.map((n) => [n, 0])) as Record<Niche, number>;
}

export function detectNiche(signals: NicheSignals): NicheDetection {
  const text = ` ${signals.transcript.toLowerCase()} `;

  const lexical = blankScores();
  const hits: Partial<Record<Niche, string[]>> = {};

  // Evidence is how many *different* markers appear, not how often any one
  // does. A stream where someone says "boss" forty times has told us one
  // thing; a transcript with "boss", "loot", "respawn" and "patch" has told
  // us four. Counting occurrences also made the score depend on transcript
  // length, which is why it is not counted here at all.
  for (const niche of NICHES) {
    for (const term of LEXICON[niche]) {
      if (text.includes(term)) (hits[niche] ??= []).push(term.trim());
    }
    const distinct = hits[niche]?.length ?? 0;
    // Saturating, so the tenth marker cannot outvote the structure of the video.
    lexical[niche] = (2 * distinct) / (distinct + 3);
  }

  const structural = structuralScores(signals);
  const scores = blankScores();
  for (const niche of NICHES) {
    scores[niche] = Math.max(0, lexical[niche] + structural.scores[niche]);
  }

  const ranked = NICHES.map((n) => [n, scores[n]] as const).sort((a, b) => b[1] - a[1]);
  const [top, topScore] = ranked[0];
  const total = ranked.reduce((sum, [, v]) => sum + v, 0);

  // Confidence is the winner's margin over the nearest *meaningfully
  // different* option. A podcast and an interview score alike because they
  // are alike — two speakers, static camera, long form — and they get almost
  // identical treatment, so being unsure between them is not a reason to fall
  // back to no treatment at all. Being unsure between a podcast and gameplay
  // very much is.
  const family = FAMILIES.find((group) => group.includes(top));
  const rival = ranked.find(([n]) => n !== top && !family?.includes(n))?.[1] ?? 0;
  const confidence = total > 0 ? Math.min(1, (topScore - rival) / Math.max(topScore, 0.75)) : 0;

  const reasons = [...structural.reasons];
  const words = hits[top];
  if (words?.length) {
    reasons.unshift(`vocabulary like "${words.slice(0, 4).join('", "')}"`);
  }

  return {
    niche: confidence >= CONFIDENCE_FLOOR && topScore > 0 ? top : 'unknown',
    confidence: Number(confidence.toFixed(3)),
    scores,
    reasons,
  };
}

export interface NicheProfile {
  label: string;
  /** Multipliers on the scoring weights — never absolute values, so a user's
   *  own weighting is shifted rather than overwritten. */
  weightBias: Partial<Record<keyof ScoreWeights, number>>;
  /** Where clip length should sit for this format, in seconds. */
  duration: { min: number; max: number };
  /**
   * How the reframer behaves, in the reframer's own units.
   *
   * `responsiveness` is the easing factor: higher chases the subject harder,
   * lower holds the frame still. `tolerancePx` is how much path error is
   * allowed when the motion is reduced to keyframes — larger means coarser,
   * calmer movement. The reframer's defaults are 0.16 and about 1.2% of the
   * crop width, so these sit either side of that.
   */
  reframe: { responsiveness: number; tolerancePx: number };
  /**
   * How hard the automatic zoom punches, and how often.
   *
   * This is where the formats differ most visibly. Gameplay lives on
   * reactions, so it punches often and hard; a lecture punching every ten
   * seconds would look unserious, so it barely moves.
   */
  zoom: ZoomStyle;
  /**
   * Default speech-vs-action balance, 0-1.
   *
   * This decides whether clips may come from loudness peaks at all, and it is
   * the single thing that makes a near-silent gameplay recording produce
   * clips: with a transcript-only pipeline it produced none. A podcast sits
   * near zero, because a laugh is not a better clip than the joke before it.
   */
  actionBalance: number;

  /** One line, shown to the user. */
  rationale: string;
}

const PROFILES: Record<Niche, NicheProfile> = {
  gameplay: {
    label: 'Gameplay',
    weightBias: { surprise: 1.5, emotion: 1.35, speechIntensity: 1.3, hook: 1.2, storytelling: 0.7, context: 0.75, action: 2.4, visualPace: 1.6, quotable: 0.7 },
    duration: { min: 12, max: 35 },
    reframe: { responsiveness: 0.34, tolerancePx: 8 },
    zoom: { maxZoom: 1.32, threshold: 0.45, holdSec: 0.7, rampSec: 0.35, minGapSec: 3.5, maxCoverage: 0.4, maxQuietSec: 6 },
    actionBalance: 0.6,
    rationale: 'Short and reaction-led, with framing that keeps up with the action.',
  },
  podcast: {
    label: 'Podcast',
    weightBias: { selfContained: 1.45, storytelling: 1.3, context: 1.25, payoff: 1.2, speechIntensity: 0.8, action: 0.6, exchange: 1.5, hotTake: 1.35, quotable: 1.15 },
    duration: { min: 35, max: 90 },
    reframe: { responsiveness: 0.09, tolerancePx: 26 },
    zoom: { maxZoom: 1.14, threshold: 0.72, holdSec: 1.2, rampSec: 0.6, minGapSec: 12, maxCoverage: 0.2, maxQuietSec: 6.5 },
    actionBalance: 0.02,
    rationale: 'Longer, complete thoughts, with the frame held still on the speaker.',
  },
  interview: {
    label: 'Interview',
    weightBias: { selfContained: 1.4, surprise: 1.25, payoff: 1.2, storytelling: 1.15, action: 0.6, exchange: 1.4, quotable: 1.2 },
    duration: { min: 30, max: 75 },
    reframe: { responsiveness: 0.11, tolerancePx: 22 },
    zoom: { maxZoom: 1.16, threshold: 0.68, holdSec: 1.1, rampSec: 0.55, minGapSec: 10, maxCoverage: 0.22, maxQuietSec: 6.5 },
    actionBalance: 0.02,
    rationale: 'Question-and-answer pairs kept whole, framing steady between speakers.',
  },
  education: {
    label: 'Education',
    weightBias: { information: 1.5, clarity: 1.35, selfContained: 1.3, emotion: 0.8, surprise: 0.85, action: 0.5, quotable: 1.25, hotTake: 0.8 },
    duration: { min: 30, max: 75 },
    reframe: { responsiveness: 0.12, tolerancePx: 20 },
    zoom: { maxZoom: 1.1, threshold: 0.8, holdSec: 1.2, rampSec: 0.6, minGapSec: 15, maxCoverage: 0.12, maxQuietSec: 7 },
    actionBalance: 0.02,
    rationale: 'Complete explanations rather than the loudest moments.',
  },
  motivation: {
    label: 'Motivation',
    weightBias: { hook: 1.5, emotion: 1.45, payoff: 1.3, retention: 1.2, information: 0.8, action: 1.2, quotable: 1.5, hotTake: 1.2 },
    duration: { min: 18, max: 45 },
    reframe: { responsiveness: 0.2, tolerancePx: 14 },
    zoom: { maxZoom: 1.26, threshold: 0.55, holdSec: 0.8, rampSec: 0.4, minGapSec: 6, maxCoverage: 0.3, maxQuietSec: 5.5 },
    actionBalance: 0.12,
    rationale: 'Punchy openings and a strong closing line.',
  },
  product: {
    label: 'Product',
    weightBias: { information: 1.35, clarity: 1.3, hook: 1.2, selfContained: 1.2, action: 0.6, visualPace: 1.2 },
    duration: { min: 20, max: 50 },
    reframe: { responsiveness: 0.15, tolerancePx: 16 },
    zoom: { maxZoom: 1.18, threshold: 0.65, holdSec: 1.0, rampSec: 0.5, minGapSec: 9, maxCoverage: 0.2, maxQuietSec: 6.5 },
    actionBalance: 0.05,
    rationale: 'One clear claim or feature per clip.',
  },
  vlog: {
    label: 'Vlog',
    weightBias: { emotion: 1.3, hook: 1.25, storytelling: 1.15, information: 0.85, action: 1.4, visualPace: 1.4 },
    duration: { min: 15, max: 45 },
    reframe: { responsiveness: 0.26, tolerancePx: 11 },
    zoom: { maxZoom: 1.24, threshold: 0.55, holdSec: 0.8, rampSec: 0.4, minGapSec: 5, maxCoverage: 0.32, maxQuietSec: 6 },
    actionBalance: 0.2,
    rationale: 'Moments and reactions, with framing that follows a handheld camera.',
  },
};

export function nicheProfile(niche: Niche): NicheProfile {
  return PROFILES[niche];
}

/** With no niche detected, allow a little action but let speech lead. */
const UNKNOWN_ACTION_BALANCE = 0.1;

/**
 * Resolve the speech-vs-action balance actually used for a run.
 *
 * An explicit user choice always wins — that is the point of the control.
 * Only when it is left alone does the detected niche decide, and an undetected
 * niche falls back to mostly-speech, which is what the pipeline did before this
 * existed.
 */
export function resolveActionBalance(
  requested: number | null | undefined,
  niche: Niche | 'unknown',
): number {
  if (typeof requested === 'number' && Number.isFinite(requested)) {
    return Math.min(1, Math.max(0, requested));
  }
  return niche === 'unknown' ? UNKNOWN_ACTION_BALANCE : PROFILES[niche].actionBalance;
}

/**
 * Bend the scoring weights toward the detected niche.
 *
 * The bias is applied as a multiplier and then renormalised, so a user who
 * has deliberately turned "information" up still has it relatively high —
 * the niche shifts the balance, it does not replace their choices.
 */
export function biasWeights(weights: ScoreWeights, niche: Niche | 'unknown'): ScoreWeights {
  if (niche === 'unknown') return { ...weights };
  const bias = PROFILES[niche].weightBias;

  const out = { ...weights };
  let sumBefore = 0;
  let sumAfter = 0;
  for (const key of Object.keys(out) as (keyof ScoreWeights)[]) {
    sumBefore += out[key];
    out[key] = out[key] * (bias[key] ?? 1);
    sumAfter += out[key];
  }
  // Keep the overall scale, so scores stay comparable between projects.
  if (sumAfter > 0) {
    const scale = sumBefore / sumAfter;
    for (const key of Object.keys(out) as (keyof ScoreWeights)[]) {
      out[key] = Number((out[key] * scale).toFixed(4));
    }
  }
  return out;
}

/** Clip length for the niche, kept inside whatever the user asked for. */
export function biasDuration(
  niche: Niche | 'unknown',
  requested: { min: number; max: number },
): { min: number; max: number } {
  if (niche === 'unknown') return requested;
  const { duration } = PROFILES[niche];
  // Never widen past the user's own bounds — they chose a preset for a reason.
  const clamp = (v: number) => Math.min(Math.max(v, requested.min), requested.max);
  const min = clamp(duration.min);
  const max = clamp(duration.max);
  // If the profile's range falls entirely outside what was asked for, the
  // request wins outright rather than collapsing to a single length.
  if (max - min < 1) return requested;
  return { min, max };
}
