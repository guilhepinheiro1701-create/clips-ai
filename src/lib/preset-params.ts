/**
 * A learning preset's generation parameters: what a preset sets about the
 * clips themselves, next to its neurons (which only reweigh the score).
 * Every field is optional; one left out keeps what the project chose.
 *
 * Shared by the server (applied to a run's options) and the Learning page
 * (the sliders), so both read the same ranges.
 */
import { z } from 'zod';
import type { ProcessingOptions } from '@/types';

export const ZOOM_STRENGTHS = ['off', 'subtle', 'normal', 'strong'] as const;
export type ZoomStrength = (typeof ZOOM_STRENGTHS)[number];

/** How far each strength takes the niche's planned zoom (1 = as planned). */
export const ZOOM_STRENGTH_SCALE: Record<ZoomStrength, number> = { off: 0, subtle: 0.5, normal: 1, strong: 1.5 };

export const presetParamsSchema = z
  .object({
    // --- Shorts -------------------------------------------------------------
    /** Clip length bounds, seconds. */
    clipMinSec: z.number().int().min(8).max(180),
    clipMaxSec: z.number().int().min(10).max(300),
    /** Most clips per video. */
    maxClips: z.number().int().min(1).max(30),
    /** Clips scoring under this (0-100) are not kept; the best one always is. */
    minScore: z.number().int().min(0).max(95),
    /** How hard the automatic zoom punches in. */
    zoomStrength: z.enum(ZOOM_STRENGTHS),
    /** How sure the selection must be: fewer, safer clips, or more to choose from. */
    intensity: z.enum(['strict', 'balanced', 'broad']),
    /** Burn the captions in. */
    captions: z.boolean(),
    /** Put the hook on screen over the first seconds. */
    headline: z.boolean(),
    // --- Long videos from a live -------------------------------------------
    /** Length of each long video, minutes. */
    longMinMin: z.number().int().min(2).max(120),
    longMaxMin: z.number().int().min(3).max(240),
    /** Long videos per activity of the live (a game, a react): 1 keeps them apart. */
    longPerActivity: z.number().int().min(1).max(4),
    /** Leave the "starting soon" opening, the goodbye, and breaks out. */
    skipOpening: z.boolean(),
    skipClosing: z.boolean(),
    skipBreaks: z.boolean(),
    /** Shortest stretch that counts as an activity of its own, minutes. */
    minActivityMin: z.number().int().min(3).max(60),
  })
  .partial();

export type PresetParams = z.infer<typeof presetParamsSchema>;

/** The parameters as the Learning page shows them, with their ranges. */
export const PRESET_PARAM_FIELDS: Array<
  | { key: keyof PresetParams; group: 'shorts' | 'long'; label: string; hint: string; kind: 'number'; min: number; max: number; step: number; unit: string }
  | { key: keyof PresetParams; group: 'shorts' | 'long'; label: string; hint: string; kind: 'boolean' }
  | { key: keyof PresetParams; group: 'shorts' | 'long'; label: string; hint: string; kind: 'choice'; choices: readonly string[] }
> = [
  { key: 'clipMinSec', group: 'shorts', label: 'Clipe mais curto', hint: 'Nenhum clipe menor que isto.', kind: 'number', min: 8, max: 180, step: 1, unit: 's' },
  { key: 'clipMaxSec', group: 'shorts', label: 'Clipe mais longo', hint: 'Nenhum clipe maior que isto.', kind: 'number', min: 10, max: 300, step: 1, unit: 's' },
  { key: 'maxClips', group: 'shorts', label: 'Clipes por vídeo', hint: 'No máximo esta quantidade de cada vídeo.', kind: 'number', min: 1, max: 30, step: 1, unit: '' },
  { key: 'minScore', group: 'shorts', label: 'Nota mínima', hint: 'Clipes abaixo desta nota saem. O melhor sempre fica.', kind: 'number', min: 0, max: 95, step: 1, unit: '' },
  { key: 'intensity', group: 'shorts', label: 'Seleção', hint: 'Rigorosa fica só com os certeiros; ampla dá mais opções.', kind: 'choice', choices: ['strict', 'balanced', 'broad'] },
  { key: 'zoomStrength', group: 'shorts', label: 'Zoom automático', hint: 'Força da aproximação nos momentos de ênfase.', kind: 'choice', choices: ZOOM_STRENGTHS },
  { key: 'captions', group: 'shorts', label: 'Legendas', hint: 'Coloca as legendas no clipe.', kind: 'boolean' },
  { key: 'headline', group: 'shorts', label: 'Título na tela', hint: 'Uma manchete curta do começo ao fim do clipe.', kind: 'boolean' },
  { key: 'longMinMin', group: 'long', label: 'Vídeo longo mais curto', hint: 'Cada vídeo longo dura pelo menos isto.', kind: 'number', min: 2, max: 120, step: 1, unit: 'min' },
  { key: 'longMaxMin', group: 'long', label: 'Vídeo longo mais longo', hint: 'Trechos maiores são divididos no ponto mais calmo.', kind: 'number', min: 3, max: 240, step: 1, unit: 'min' },
  { key: 'longPerActivity', group: 'long', label: 'Vídeos por atividade', hint: 'Quantos vídeos longos um jogo ou react pode dar.', kind: 'number', min: 1, max: 4, step: 1, unit: '' },
  { key: 'minActivityMin', group: 'long', label: 'Atividade mais curta', hint: 'Jogo ou react menor que isto se junta ao vizinho.', kind: 'number', min: 3, max: 60, step: 1, unit: 'min' },
  { key: 'skipOpening', group: 'long', label: 'Pular a abertura', hint: 'A tela de “já começa” e o aquecimento.', kind: 'boolean' },
  { key: 'skipClosing', group: 'long', label: 'Pular a despedida', hint: 'O fim da live, a raid e o encerramento.', kind: 'boolean' },
  { key: 'skipBreaks', group: 'long', label: 'Pular intervalos', hint: 'Telas de “já volto” e pausas em silêncio.', kind: 'boolean' },
];

/** What a field starts at when it stops following the project. */
export const PRESET_PARAM_STARTS: Required<PresetParams> = {
  clipMinSec: 15, clipMaxSec: 45, maxClips: 8, minScore: 55, zoomStrength: 'normal', intensity: 'balanced', captions: true, headline: true,
  longMinMin: 8, longMaxMin: 25, longPerActivity: 1, minActivityMin: 6, skipOpening: true, skipClosing: true, skipBreaks: true,
};
export const PRESET_CHOICE_WORDS: Record<string, string> = { strict: 'Rigorosa', balanced: 'Equilibrada', broad: 'Ampla', off: 'Sem', subtle: 'Leve', normal: 'Normal', strong: 'Forte' };

/** Read stored parameters, dropping anything out of range rather than failing a run. */
export function readPresetParams(raw: unknown): PresetParams {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const field = presetParamsSchema.shape[k as keyof PresetParams];
    if (field && field.safeParse(v).success) out[k] = v;
  }
  return out as PresetParams;
}

/** A run's options with the preset's parameters on top. */
export function applyPresetParams(options: ProcessingOptions, params: PresetParams): ProcessingOptions {
  const next: ProcessingOptions = { ...options };
  if (params.clipMinSec !== undefined || params.clipMaxSec !== undefined) {
    const min = params.clipMinSec ?? options.minDurationSec;
    const max = Math.max(min + 5, params.clipMaxSec ?? options.maxDurationSec);
    next.minDurationSec = min;
    next.maxDurationSec = max;
  }
  if (params.maxClips !== undefined) next.clipCount = String(params.maxClips) as ProcessingOptions['clipCount'];
  if (params.minScore !== undefined) next.minScore = params.minScore;
  if (params.intensity !== undefined) next.intensity = params.intensity;
  if (params.zoomStrength !== undefined) {
    next.zoomStrength = params.zoomStrength;
    if (params.zoomStrength === 'off') next.autoZoom = false;
  }
  if (params.captions !== undefined) next.captions = params.captions;
  if (params.headline !== undefined) next.headline = params.headline;
  const long = {
    ...(params.longMinMin !== undefined ? { minMin: params.longMinMin } : {}),
    ...(params.longMaxMin !== undefined ? { maxMin: params.longMaxMin } : {}),
    ...(params.longPerActivity !== undefined ? { perActivity: params.longPerActivity } : {}),
    ...(params.minActivityMin !== undefined ? { minActivityMin: params.minActivityMin } : {}),
    ...(params.skipOpening !== undefined ? { skipOpening: params.skipOpening } : {}),
    ...(params.skipClosing !== undefined ? { skipClosing: params.skipClosing } : {}),
    ...(params.skipBreaks !== undefined ? { skipBreaks: params.skipBreaks } : {}),
  };
  if (Object.keys(long).length) next.long = { ...options.long, ...long };
  return next;
}
