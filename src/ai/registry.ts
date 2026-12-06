/**
 * Provider resolution and capability reporting.
 *
 * One rule governs this file: the app must stay fully usable when nothing is
 * configured. `resolveAIProvider` therefore always returns *something*, and
 * `getCapabilities` tells the UI exactly what is and isn't real so the banners
 * it shows are honest.
 */
import { ytDlpImpersonation, ytDlpStatus } from '@/video/ytdlp';
import { env } from '@/lib/env';
import type { Capabilities } from '@/types';
import { getFfmpegVersion } from '@/video/ffmpeg';
import { pickEncoder } from '@/video/encoder';
import { HeuristicProvider } from './providers/heuristic';
import { OpenAIProvider } from './providers/openai';
import { AnthropicProvider } from './providers/anthropic';
import { OllamaProvider, listOllamaModels, ollamaHealth } from './providers/ollama';
import { DemoTranscriptionProvider } from './providers/transcription-demo';
import { OpenAITranscriptionProvider } from './providers/transcription-openai';
import { DeepgramTranscriptionProvider } from './providers/transcription-deepgram';
import { LocalWhisperProvider } from './providers/transcription-local';
import type { AIProvider, TranscriptionProvider } from './providers/types';
import { meteredProvider } from './meter';
import { currentEngine, ollamaTarget, refreshEngine } from './engine';

export const heuristicProvider = new HeuristicProvider();

/** The configured provider, its calls counted into the running job's AI meter. */
export function resolveAIProvider(): { provider: AIProvider; fallback: AIProvider } {
  const chosen = chooseAIProvider();
  return chosen.provider === chosen.fallback ? chosen : { ...chosen, provider: meteredProvider(chosen.provider) };
}

/**
 * The model that has the last word: ranking the finalists and writing their
 * titles. Two levels, like an assistant editor and an editor: a small fast
 * local model screens every candidate, a stronger one (OLLAMA_FINAL_MODEL)
 * looks only at the dozen that made it. Without one — or with a hosted
 * provider, which is already the strong model — it is the main provider.
 */
export function resolveFinalsProvider(primary: AIProvider = resolveAIProvider().provider): AIProvider {
  // The finalists' model lives on the main server; the second engine is already the stronger model.
  if (primary.id !== 'ollama' || currentEngine() !== 'main' || !env.OLLAMA_FINAL_MODEL || env.OLLAMA_FINAL_MODEL === env.OLLAMA_MODEL) return primary;
  return meteredProvider(new OllamaProvider(env.OLLAMA_FINAL_MODEL));
}

/**
 * Run a finals step on the stronger model, and on the main one if that fails
 * (not pulled, out of memory): the second level is an upgrade, never a new
 * way for a run to lose its ranking.
 */
export async function onFinalsModel<T>(
  primary: AIProvider,
  run: (provider: AIProvider) => Promise<T>,
  onFallback?: (reason: string) => void,
): Promise<T> {
  const finals = resolveFinalsProvider(primary);
  if (finals === primary) return run(primary);
  try {
    return await run(finals);
  } catch (err) {
    onFallback?.(`${finals.label} could not take the final pass (${(err as Error).message}); ${primary.label} did it instead.`);
    return run(primary);
  }
}

function chooseAIProvider(): { provider: AIProvider; fallback: AIProvider } {
  const fallback = heuristicProvider;
  if (env.FORCE_DEMO_MODE) return { provider: fallback, fallback };

  const openai = new OpenAIProvider();
  const anthropic = new AnthropicProvider();
  const ollama = new OllamaProvider();

  // Claude or ChatGPT chosen in Settings > AI server, with a key there.
  const engine = currentEngine();
  if (engine === 'anthropic' && anthropic.isConfigured()) return { provider: anthropic, fallback };
  if (engine === 'openai' && openai.isConfigured()) return { provider: openai, fallback };

  switch (env.AI_PROVIDER) {
    case 'openai':
      return { provider: openai.isConfigured() ? openai : fallback, fallback };
    case 'anthropic':
      return { provider: anthropic.isConfigured() ? anthropic : fallback, fallback };
    case 'ollama':
      return { provider: ollama.isConfigured() ? ollama : fallback, fallback };
    case 'heuristic':
      return { provider: fallback, fallback };
    case 'auto':
    default:
      // Ollama last of the real providers: it is only ever configured on
      // purpose, but a hosted key is both faster and stronger, so someone
      // holding both should get that unless they ask for local explicitly.
      if (anthropic.isConfigured()) return { provider: anthropic, fallback };
      if (openai.isConfigured()) return { provider: openai, fallback };
      if (ollama.isConfigured()) return { provider: ollama, fallback };
      return { provider: fallback, fallback };
  }
}

export function resolveTranscriptionProvider(): {
  provider: TranscriptionProvider;
  fallback: TranscriptionProvider;
} {
  const fallback = new DemoTranscriptionProvider();
  if (env.FORCE_DEMO_MODE) return { provider: fallback, fallback };

  const deepgram = new DeepgramTranscriptionProvider();
  const openai = new OpenAITranscriptionProvider();
  const local = new LocalWhisperProvider();

  switch (env.TRANSCRIPTION_PROVIDER) {
    case 'openai':
      return { provider: openai.isConfigured() ? openai : fallback, fallback };
    case 'deepgram':
      return { provider: deepgram.isConfigured() ? deepgram : fallback, fallback };
    case 'local':
      return { provider: local.isConfigured() ? local : fallback, fallback };
    case 'demo':
      return { provider: fallback, fallback };
    case 'auto':
    default:
      // Deepgram first: it is the only one that diarises natively.
      if (deepgram.isConfigured()) return { provider: deepgram, fallback };
      if (openai.isConfigured()) return { provider: openai, fallback };
      if (local.isConfigured()) return { provider: local, fallback };
      return { provider: fallback, fallback };
  }
}

let capabilitiesCache: { value: Capabilities; at: number } | null = null;
const CAPABILITIES_TTL_MS = 30_000;

export async function getCapabilities(force = false): Promise<Capabilities> {
  if (!force && capabilitiesCache && Date.now() - capabilitiesCache.at < CAPABILITIES_TTL_MS) {
    return capabilitiesCache.value;
  }

  const [ffmpegVersion, ytdlp, impersonate] = await Promise.all([getFfmpegVersion(), ytDlpStatus(), ytDlpImpersonation(), refreshEngine()]);
  const videoEncoder = ffmpegVersion ? await pickEncoder() : null;
  const { provider: ai } = resolveAIProvider();
  const { provider: transcription } = resolveTranscriptionProvider();

  const reasons: string[] = [];

  // A local model is configured by naming it, which says nothing about whether
  // the server is up or the weights were ever pulled. Reporting it as working
  // and then quietly falling back mid-run is exactly the dishonesty the banner
  // exists to prevent, so ask Ollama before claiming anything.
  let localModelReady = true;
  if (ai.id === 'ollama') {
    const target = ollamaTarget();
    const installed = await listOllamaModels(target.baseUrl);
    if (installed === null) {
      localModelReady = false;
      reasons.push(`${target.label} is configured but is not answering at ${target.baseUrl} — analysis uses the built-in engine until it is running.`);
    } else if (!installed.includes(target.model)) {
      localModelReady = false;
      reasons.push(
        target.engine === 'alt'
          ? `${target.label} is running but does not offer the model "${target.model}".`
          : `Ollama is running but the model "${target.model}" is not installed — pull it with: ollama pull ${target.model}`,
      );
    }
  }

  const aiConfigured = ai.id !== 'heuristic' && localModelReady;
  // Where a loaded local model runs (GPU or CPU) and how fast it last went.
  const aiHealth = ai.id === 'ollama' && aiConfigured ? await ollamaHealth().catch(() => null) : null;
  const transcriptionConfigured = transcription.id !== 'demo';

  if (env.FORCE_DEMO_MODE) reasons.push('FORCE_DEMO_MODE is enabled.');
  if (ai.id === 'heuristic') reasons.push('No LLM configured — using the built-in heuristic analysis engine.');
  if (!transcriptionConfigured) {
    reasons.push('No transcription API key configured — transcripts are generated from the audio silence map with a demo script.');
  }
  if (!ffmpegVersion) {
    reasons.push('ffmpeg was not found — media validation, reframing and rendering are unavailable.');
  }

  const value: Capabilities = {
    ytdlp: {
      version: ytdlp.version,
      via: ytdlp.invocation?.via ?? null,
      command: ytdlp.invocation ? [ytdlp.invocation.command, ...ytdlp.invocation.prefix].join(' ') : null,
      tried: [...new Set(ytdlp.tried.map((t) => t.via))],
      impersonate,
    },
    ffmpeg: Boolean(ffmpegVersion),
    ffmpegVersion,
    videoEncoder,
    storage: env.STORAGE_DRIVER,
    aiProvider: ai.id,
    aiConfigured,
    aiHealth: aiHealth ? [aiHealth.text, aiHealth.advice].filter(Boolean).join(' ') : null,
    transcriptionProvider: transcription.id,
    transcriptionConfigured,
    demoMode: !aiConfigured || !transcriptionConfigured || env.FORCE_DEMO_MODE,
    reasons,
  };

  capabilitiesCache = { value, at: Date.now() };
  return value;
}

export function resetCapabilitiesCache() {
  capabilitiesCache = null;
}
