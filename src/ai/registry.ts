/**
 * Provider resolution and capability reporting.
 *
 * One rule governs this file: the app must stay fully usable when nothing is
 * configured. `resolveAIProvider` therefore always returns *something*, and
 * `getCapabilities` tells the UI exactly what is and isn't real so the banners
 * it shows are honest.
 */
import { env } from '@/lib/env';
import type { Capabilities } from '@/types';
import { getFfmpegVersion } from '@/video/ffmpeg';
import { HeuristicProvider } from './providers/heuristic';
import { OpenAIProvider } from './providers/openai';
import { AnthropicProvider } from './providers/anthropic';
import { DemoTranscriptionProvider } from './providers/transcription-demo';
import { OpenAITranscriptionProvider } from './providers/transcription-openai';
import { DeepgramTranscriptionProvider } from './providers/transcription-deepgram';
import { LocalWhisperProvider } from './providers/transcription-local';
import type { AIProvider, TranscriptionProvider } from './providers/types';

export const heuristicProvider = new HeuristicProvider();

export function resolveAIProvider(): { provider: AIProvider; fallback: AIProvider } {
  const fallback = heuristicProvider;
  if (env.FORCE_DEMO_MODE) return { provider: fallback, fallback };

  const openai = new OpenAIProvider();
  const anthropic = new AnthropicProvider();

  switch (env.AI_PROVIDER) {
    case 'openai':
      return { provider: openai.isConfigured() ? openai : fallback, fallback };
    case 'anthropic':
      return { provider: anthropic.isConfigured() ? anthropic : fallback, fallback };
    case 'heuristic':
      return { provider: fallback, fallback };
    case 'auto':
    default:
      if (anthropic.isConfigured()) return { provider: anthropic, fallback };
      if (openai.isConfigured()) return { provider: openai, fallback };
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

  const ffmpegVersion = await getFfmpegVersion();
  const { provider: ai } = resolveAIProvider();
  const { provider: transcription } = resolveTranscriptionProvider();

  const aiConfigured = ai.id !== 'heuristic';
  const transcriptionConfigured = transcription.id !== 'demo';

  const reasons: string[] = [];
  if (env.FORCE_DEMO_MODE) reasons.push('FORCE_DEMO_MODE is enabled.');
  if (!aiConfigured) reasons.push('No LLM API key configured — using the built-in heuristic analysis engine.');
  if (!transcriptionConfigured) {
    reasons.push('No transcription API key configured — transcripts are generated from the audio silence map with a demo script.');
  }
  if (!ffmpegVersion) {
    reasons.push('ffmpeg was not found — media validation, reframing and rendering are unavailable.');
  }

  const value: Capabilities = {
    ffmpeg: Boolean(ffmpegVersion),
    ffmpegVersion,
    storage: env.STORAGE_DRIVER,
    aiProvider: ai.id,
    aiConfigured,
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
