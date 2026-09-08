/**
 * Niche detection and what it changes.
 *
 * The point of this module is that a podcast and a gameplay recording get
 * treated differently, so the tests are written around that: real-shaped
 * transcripts and signals in, and assertions about the *consequences* —
 * clip length, weighting, framing — rather than about the label alone.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_SCORE_WEIGHTS } from '@/types';
import { planReframe } from '@/video/reframe';
import {
  CONFIDENCE_FLOOR,
  biasDuration,
  biasWeights,
  detectNiche,
  nicheProfile,
  type NicheSignals,
} from '@/ai/niche';

const base: NicheSignals = {
  transcript: '',
  durationSec: 600,
  speakerCount: 1,
  sceneChangesPerMin: 4,
  speechRatio: 0.7,
  wordsPerMinute: 150,
};

const PODCAST = `Bem-vindos a mais um episódio. Hoje o nosso convidado veio falar
  sobre a trajetória dele. Pois é, exatamente isso. E aí, me conta, como foi
  aquele momento? Cara, foi um bate-papo muito bom, e o nosso patrocinador de
  hoje ajudou bastante. Exatamente. Pois é.`;

const GAMEPLAY = `Olha o boss aí, cuidado com o spawn. Peguei um loot muito bom
  nessa fase. Esse patch nerfou a build inteira, o cooldown está enorme.
  Headshot! Foi clutch demais essa partida, subi de rank jogando assim.`;

const EDUCATION = `Vou explicar isso passo a passo. Primeiro passo: entender o
  conceito. Por exemplo, imagine que você tem dois casos. Isso significa que a
  diferença entre eles é importante. Resumindo, essa aula mostra como aprender
  de forma prática, e no tutorial a gente aprofunda.`;

describe('detecting the niche', () => {
  it('recognises a podcast from its vocabulary and its shape', () => {
    const result = detectNiche({
      ...base,
      transcript: PODCAST,
      speakerCount: 2,
      durationSec: 55 * 60,
      sceneChangesPerMin: 1,
      speechRatio: 0.92,
    });

    expect(result.niche).toBe('podcast');
    expect(result.confidence).toBeGreaterThan(CONFIDENCE_FLOOR);
    // The reasons are shown to the user, so they have to be about this video.
    expect(result.reasons.join(' ')).toMatch(/speakers|minutes|static|speech/);
  });

  it('recognises gameplay, including the long silences between commentary', () => {
    const result = detectNiche({
      ...base,
      transcript: GAMEPLAY,
      speakerCount: 1,
      sceneChangesPerMin: 14,
      speechRatio: 0.4,
    });

    expect(result.niche).toBe('gameplay');
    expect(result.reasons.join(' ')).toMatch(/cuts per minute|without speech/);
  });

  it('recognises a lesson', () => {
    const result = detectNiche({ ...base, transcript: EDUCATION, sceneChangesPerMin: 1, wordsPerMinute: 110 });
    expect(result.niche).toBe('education');
  });

  it('does not let vocabulary alone override the shape of the video', () => {
    // A podcast *about* games: the game words are there, but two speakers, a
    // static camera and continuous speech are not gameplay.
    const result = detectNiche({
      ...base,
      transcript: `${PODCAST} Falando em boss e loot, esse patch mudou o rank.`,
      speakerCount: 2,
      durationSec: 50 * 60,
      sceneChangesPerMin: 1,
      speechRatio: 0.93,
    });
    expect(result.niche).toBe('podcast');
  });

  it('says "unknown" rather than guessing when nothing stands out', () => {
    const result = detectNiche({ ...base, transcript: 'Então a gente foi lá e voltou. Foi isso.' });
    expect(result.niche).toBe('unknown');
    expect(result.confidence).toBeLessThan(CONFIDENCE_FLOOR);
  });

  it('is not swayed by one word repeated forty times', () => {
    const spam = { ...base, transcript: `${'boss '.repeat(40)} então a gente conversou um pouco.` };
    const honest = { ...base, transcript: GAMEPLAY };
    expect(detectNiche(spam).scores.gameplay).toBeLessThan(detectNiche(honest).scores.gameplay);
  });

  it('does not reward a long transcript for being long', () => {
    const short = detectNiche({ ...base, transcript: GAMEPLAY });
    const padded = detectNiche({
      ...base,
      transcript: `${GAMEPLAY} ${'e aí a gente seguiu em frente conversando sobre nada. '.repeat(80)}`,
    });
    // Diluted evidence should score lower, never higher.
    expect(padded.scores.gameplay).toBeLessThanOrEqual(short.scores.gameplay);
  });
});

describe('what the niche changes', () => {
  it('pulls clip length toward the format', () => {
    const requested = { min: 15, max: 90 };
    expect(biasDuration('podcast', requested).min).toBeGreaterThan(requested.min);
    expect(biasDuration('gameplay', requested).max).toBeLessThan(requested.max);
  });

  it('never widens past what the user asked for', () => {
    // The user wants 15-30s clips; a podcast profile prefers 35-90s.
    const requested = { min: 15, max: 30 };
    const out = biasDuration('podcast', requested);
    expect(out.min).toBeGreaterThanOrEqual(requested.min);
    expect(out.max).toBeLessThanOrEqual(requested.max);
    expect(out.min).toBeLessThan(out.max);
  });

  it('leaves everything alone when the niche is unknown', () => {
    const requested = { min: 15, max: 90 };
    expect(biasDuration('unknown', requested)).toEqual(requested);
    expect(biasWeights(DEFAULT_SCORE_WEIGHTS, 'unknown')).toEqual(DEFAULT_SCORE_WEIGHTS);
  });

  it('shifts the weighting toward what the format rewards', () => {
    const podcast = biasWeights(DEFAULT_SCORE_WEIGHTS, 'podcast');
    const gameplay = biasWeights(DEFAULT_SCORE_WEIGHTS, 'gameplay');

    // A podcast clip that stops mid-thought is worthless; a gameplay clip
    // lives on the reaction.
    expect(podcast.selfContained / podcast.surprise).toBeGreaterThan(
      gameplay.selfContained / gameplay.surprise,
    );
    expect(gameplay.surprise / gameplay.context).toBeGreaterThan(
      podcast.surprise / podcast.context,
    );
  });

  it('keeps the overall scale, so scores stay comparable between projects', () => {
    const before = Object.values(DEFAULT_SCORE_WEIGHTS).reduce((a, b) => a + b, 0);
    for (const niche of ['podcast', 'gameplay', 'education'] as const) {
      const after = Object.values(biasWeights(DEFAULT_SCORE_WEIGHTS, niche)).reduce((a, b) => a + b, 0);
      expect(after).toBeCloseTo(before, 1);
    }
  });

  it('shifts a user\'s own weighting rather than discarding it', () => {
    // Someone who cranked "information" right up should still be above default
    // afterwards, even under a niche that de-emphasises it.
    const custom = { ...DEFAULT_SCORE_WEIGHTS, information: 3.0 };
    const biased = biasWeights(custom, 'motivation');
    const defaultBiased = biasWeights(DEFAULT_SCORE_WEIGHTS, 'motivation');
    expect(biased.information).toBeGreaterThan(defaultBiased.information);
  });

  it('frames a talking head calmly and chases the action in gameplay', () => {
    // Asserted through the reframer itself rather than by comparing the
    // numbers: the field is an easing factor, and reading it as "smoothing"
    // once had these the wrong way round, which no naming test would catch.
    const subject = Array.from({ length: 60 }, (_, i) => ({
      t: i / 4,
      // A subject swinging across the frame.
      x: 0.5 + 0.28 * Math.sin(i / 3),
      y: 0.45,
      w: 0.16,
      h: 0.28,
      confidence: 0.9,
    }));

    const planFor = (niche: 'podcast' | 'gameplay') => {
      const { responsiveness, tolerancePx } = nicheProfile(niche).reframe;
      return planReframe({
        aspectRatio: '9:16',
        sourceWidth: 1920,
        sourceHeight: 1080,
        detections: subject,
        start: 0,
        end: 15,
        smoothing: responsiveness,
        tolerancePx,
      });
    };

    const travelled = (plan: ReturnType<typeof planReframe>) =>
      plan.keyframes.reduce(
        (sum, k, i) => (i === 0 ? 0 : sum + Math.abs(k.x - plan.keyframes[i - 1].x)),
        0,
      );

    // Same subject, same motion: the podcast frame should move less than the
    // gameplay one, and need fewer keyframes to describe it.
    expect(travelled(planFor('podcast'))).toBeLessThan(travelled(planFor('gameplay')));
    expect(planFor('podcast').keyframes.length).toBeLessThanOrEqual(
      planFor('gameplay').keyframes.length,
    );
  });
});
