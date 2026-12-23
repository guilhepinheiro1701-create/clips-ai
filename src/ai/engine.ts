/**
 * Which Ollama-style server the local AI talks to.
 *
 * "main" is OLLAMA_BASE_URL with OLLAMA_MODEL (and OLLAMA_NUM_GPU), as
 * configured. "alt" is a second server, OLLAMA_ALT_BASE_URL with
 * OLLAMA_ALT_MODEL: on the owner's Umbrel that is juntosVRAM, a bigger model
 * split across two graphics cards. The choice is made in Settings and kept in
 * the database, so it survives a restart and reaches a separate worker
 * process; it is read again at most every few seconds.
 */
import { env } from '@/lib/env';
import { prisma } from '@/lib/db';
import { apiKey, refreshKeys } from './keys';

/**
 * main: OLLAMA_BASE_URL. alt: the second Ollama-style server. anthropic and
 * openai: Claude or ChatGPT by API key (ai/keys.ts); the transcript then
 * leaves this machine.
 */
export type AiEngine = 'main' | 'alt' | 'anthropic' | 'openai';
export const AI_ENGINES: AiEngine[] = ['main', 'alt', 'anthropic', 'openai'];

const KEY = 'aiEngine';
const MODEL_KEY = 'ollamaModel';
const TTL_MS = 5_000;

let chosen: AiEngine = 'main';
/** The main server's model picked in Settings; empty = OLLAMA_MODEL. */
let chosenModel = '';
let readAt = 0;
let reading: Promise<void> | null = null;

export function altEngineConfigured(): boolean {
  return Boolean(env.OLLAMA_ALT_BASE_URL && env.OLLAMA_ALT_MODEL);
}

/** The engine in use: a chosen one only while it is configured, else the main server. */
export function currentEngine(): AiEngine {
  if (chosen === 'alt') return altEngineConfigured() ? 'alt' : 'main';
  if (chosen === 'anthropic' || chosen === 'openai') return apiKey(chosen) ? chosen : 'main';
  return 'main';
}

export interface OllamaTarget {
  engine: AiEngine;
  baseUrl: string;
  model: string;
  /** Layers to force onto the card; only for the main server, which was measured. */
  numGpu: number | undefined;
  /** The largest prompt window this server takes; prompts are sized to it. */
  maxCtx: number;
  label: string;
}

const clampCtx = (n: number) => Math.max(4096, Math.min(32_768, n));

export function ollamaTarget(): OllamaTarget {
  if (currentEngine() === 'alt') {
    return {
      engine: 'alt',
      baseUrl: env.OLLAMA_ALT_BASE_URL,
      model: env.OLLAMA_ALT_MODEL,
      numGpu: undefined,
      // Such a server may ignore num_ctx and keep the window it was loaded
      // with; a longer prompt would be cut, so the window is configured.
      maxCtx: clampCtx(env.OLLAMA_ALT_MAX_CTX || 8192),
      label: env.OLLAMA_ALT_LABEL || 'Second AI server',
    };
  }
  return mainTarget();
}

/** The Ollama on this machine, whatever engine judges the clips: what the assistant (src/agent) always uses. */
export function mainTarget(): OllamaTarget {
  const model = chosenModel || env.OLLAMA_MODEL;
  return {
    engine: 'main',
    baseUrl: env.OLLAMA_BASE_URL,
    model,
    // Measured for OLLAMA_MODEL only: another model may not fit the card.
    numGpu: env.OLLAMA_NUM_GPU > 0 && model === env.OLLAMA_MODEL ? env.OLLAMA_NUM_GPU : undefined,
    maxCtx: clampCtx(env.OLLAMA_MAX_CTX || 16_384),
    label: 'Ollama',
  };
}

/**
 * Bring the cached choice up to date. Cheap to call before every AI request:
 * it reads the database at most once per TTL, and a failed read keeps the
 * last known choice.
 */
export function refreshEngine(): Promise<void> {
  const keys = refreshKeys();
  if (Date.now() - readAt < TTL_MS) return keys;
  if (!reading) {
    reading = prisma.appSetting
      .findMany({ where: { key: { in: [KEY, MODEL_KEY] } } })
      .then((rows) => {
        const get = (k: string) => rows.find((r) => r.key === k)?.value ?? '';
        const value = get(KEY) as AiEngine;
        chosen = AI_ENGINES.includes(value) ? value : 'main';
        chosenModel = get(MODEL_KEY);
        readAt = Date.now();
      })
      .catch(() => {})
      .finally(() => {
        reading = null;
      });
  }
  return Promise.all([reading, keys]).then(() => {});
}

/** The main server's model; '' goes back to OLLAMA_MODEL. */
export async function setMainModel(model: string): Promise<void> {
  if (model) await prisma.appSetting.upsert({ where: { key: MODEL_KEY }, create: { key: MODEL_KEY, value: model }, update: { value: model } });
  else await prisma.appSetting.deleteMany({ where: { key: MODEL_KEY } });
  chosenModel = model;
  readAt = Date.now();
}

export function mainModel(): string {
  return chosenModel || env.OLLAMA_MODEL;
}

export async function setEngine(engine: AiEngine): Promise<void> {
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: engine }, update: { value: engine } });
  chosen = engine;
  readAt = Date.now();
}

/** Tests only. */
export function resetEngineCache() {
  chosen = 'main';
  chosenModel = '';
  readAt = 0;
  reading = null;
}
