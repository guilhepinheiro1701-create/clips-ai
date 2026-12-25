/**
 * How much of a job's time went to the AI, and how fast it went.
 *
 * A job runs inside `withAiMeter`, and every provider call made anywhere
 * beneath it — the brief, discovery, the judge, the AI watch — is counted
 * into that job's meter through AsyncLocalStorage, so two jobs running at
 * once never mix their numbers. Providers that report tokens (Ollama) add
 * them; the others add calls and time.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { AIProvider } from './providers/types';

export interface AiMeter {
  calls: number;
  failed: number;
  /** Wall-clock time spent waiting on AI calls (overlapping calls overlap). */
  ms: number;
  promptTokens: number;
  outputTokens: number;
  /** Time the model spent writing, for tokens per second. */
  outputMs: number;
  /** Calls being answered right now. */
  open: number;
  /** Awaited before each call: where a long job can step aside (workers/runner.ts). */
  gate?: () => Promise<void>;
}

const store = new AsyncLocalStorage<AiMeter>();

export function newAiMeter(): AiMeter {
  return { calls: 0, failed: 0, ms: 0, promptTokens: 0, outputTokens: 0, outputMs: 0, open: 0 };
}

export function withAiMeter<T>(meter: AiMeter, fn: () => Promise<T>): Promise<T> {
  return store.run(meter, fn);
}

/** Tokens reported by a provider for the call in flight. */
export function meterTokens(promptTokens: number, outputTokens: number, outputMs: number) {
  const m = store.getStore();
  if (!m) return;
  m.promptTokens += promptTokens;
  m.outputTokens += outputTokens;
  m.outputMs += outputMs;
}

async function timed<T>(fn: () => Promise<T>): Promise<T> {
  const m = store.getStore();
  await m?.gate?.();
  const started = Date.now();
  if (m) m.open++;
  try {
    return await fn();
  } catch (err) {
    if (m) m.failed++;
    throw err;
  } finally {
    if (m) {
      m.open--;
      m.calls++;
      m.ms += Date.now() - started;
    }
  }
}

/** The same provider, with every call counted into the current job's meter. */
export function meteredProvider(p: AIProvider): AIProvider {
  return {
    id: p.id,
    label: p.label,
    isConfigured: () => p.isConfigured(),
    contextTokens: () => p.contextTokens(),
    supportsVision: () => p.supportsVision(),
    analyzeSegments: (req) => timed(() => p.analyzeSegments(req)),
    generateMetadata: (req) => timed(() => p.generateMetadata(req)),
    completeJson: (req) => timed(() => p.completeJson(req)),
  };
}
