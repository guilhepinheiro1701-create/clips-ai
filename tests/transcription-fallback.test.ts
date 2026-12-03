/** TRANSCRIPTION_FALLBACK: what a failed transcription turns into. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCache } from '@/lib/env';
import { ProviderError } from '@/ai/providers/types';
import { transcriptionService } from '@/services/transcription';

const providers = vi.hoisted(() => ({
  local: { id: 'local', label: 'Local whisper.cpp', transcribe: vi.fn() },
  demo: { id: 'demo', label: 'Demo', transcribe: vi.fn(async () => ({ provider: 'demo', segments: [{}] })) },
  configured: true,
}));

vi.mock('@/ai/registry', () => ({
  resolveTranscriptionProvider: () => ({
    provider: providers.configured ? providers.local : providers.demo,
    fallback: providers.demo,
  }),
}));

const run = () => transcriptionService.transcribeFile('audio.wav', 30, { language: 'pt' });

beforeEach(() => {
  providers.configured = true;
  providers.demo.transcribe.mockClear();
  providers.local.transcribe.mockRejectedValue(new Error('model file not found'));
  // Pinned, so a developer's .env does not decide these.
  process.env.TRANSCRIPTION_PROVIDER = 'local';
  process.env.FORCE_DEMO_MODE = 'false';
  process.env.TRANSCRIPTION_FALLBACK = 'false';
  resetEnvCache();
});

afterEach(() => {
  delete process.env.TRANSCRIPTION_FALLBACK;
  resetEnvCache();
});

describe('TRANSCRIPTION_FALLBACK', () => {
  it('uses the demo script by default', async () => {
    delete process.env.TRANSCRIPTION_FALLBACK;
    resetEnvCache();
    expect((await run()).provider).toBe('demo');
  });

  it('fails without retrying when off, and never runs the demo provider', async () => {
    await expect(run()).rejects.toMatchObject({ code: 'transcription_failed', retryable: false });
    expect(providers.demo.transcribe).not.toHaveBeenCalled();
  });

  it('fails when off and no real provider is set up', async () => {
    providers.configured = false;
    await expect(run()).rejects.toMatchObject({ code: 'transcription_failed' });
    expect(providers.demo.transcribe).not.toHaveBeenCalled();
  });

  it('treats a recording with no speech as an empty transcript when off', async () => {
    providers.local.transcribe.mockRejectedValue(new ProviderError('no segments', 'local', 'empty_response', false));
    expect(await run()).toMatchObject({ provider: 'local', segments: [], fullText: '' });
  });
});
