/**
 * The whisper.cpp adapter, driven by a stand-in binary.
 *
 * The model itself is not the risk — it is OpenAI's, and it either decodes or
 * it does not. What this app owns is the contract with the CLI: the flags it
 * passes, and turning token-per-row output back into segments with word
 * timings, which is what the karaoke captions are built from. A stub binary
 * exercises exactly that, without a 574 MB download.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { resetEnvCache } from '@/lib/env';
import { LocalWhisperProvider } from '@/ai/providers/transcription-local';
import { ProviderError } from '@/ai/providers/types';

const STUB = path.resolve('tests/stubs/fake-whisper.mjs');

beforeEach(() => {
  process.env.LOCAL_WHISPER_PATH = STUB;
  process.env.LOCAL_WHISPER_MODEL = '/models/ggml-large-v3-turbo-q5_0.bin';
  resetEnvCache();
});

const request = {
  audioPath: '/tmp/audio.wav',
  language: 'en',
  durationSec: 3.1,
};

describe('local whisper.cpp transcription', () => {
  it('needs both a binary and a model before it claims to be configured', () => {
    expect(new LocalWhisperProvider().isConfigured()).toBe(true);

    process.env.LOCAL_WHISPER_MODEL = '';
    resetEnvCache();
    expect(new LocalWhisperProvider().isConfigured()).toBe(false);
  });

  it('fails with a terminal error, not a retry loop, when unconfigured', async () => {
    process.env.LOCAL_WHISPER_PATH = '';
    resetEnvCache();

    const err = await new LocalWhisperProvider().transcribe(request).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.code).toBe('not_configured');
    expect(err.retryable).toBe(false);
  });

  it('regroups token-per-row output into sentences', async () => {
    const result = await new LocalWhisperProvider().transcribe(request);

    // The stub emits two sentences; -ml 1 splits them into ten rows.
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0].text).toBe('This is the first sentence.');
    expect(result.segments[1].text).toBe('And here is another one.');
    expect(result.fullText).toBe('This is the first sentence. And here is another one.');
  });

  it('keeps per-word timings, which is what the karaoke captions need', async () => {
    const result = await new LocalWhisperProvider().transcribe(request);
    const words = result.segments[0].words ?? [];

    expect(words.map((w) => w.w)).toEqual(['This', 'is', 'the', 'first', 'sentence.']);
    // Milliseconds in, seconds out.
    expect(words[0]).toMatchObject({ s: 0, e: 0.32 });
    expect(words[3]).toMatchObject({ s: 0.6, e: 0.9 });

    // Word timings must stay inside their segment, or captions drift.
    for (const w of words) {
      expect(w.s).toBeGreaterThanOrEqual(result.segments[0].start);
      expect(w.e).toBeLessThanOrEqual(result.segments[0].end);
    }
  });

  it('spans each segment from its first word to its last', async () => {
    const result = await new LocalWhisperProvider().transcribe(request);
    expect(result.segments[0]).toMatchObject({ start: 0, end: 1.4 });
    expect(result.segments[1]).toMatchObject({ start: 1.6, end: 3.1 });
  });

  it('reports the model it used and the language whisper detected', async () => {
    const result = await new LocalWhisperProvider().transcribe(request);
    expect(result.provider).toBe('local');
    expect(result.model).toBe('ggml-large-v3-turbo-q5_0.bin');
    expect(result.language).toBe('en');
  });

  it('drives progress to completion so the job UI does not stall', async () => {
    const seen: number[] = [];
    await new LocalWhisperProvider().transcribe({ ...request, onProgress: (f) => seen.push(f) });

    expect(seen.length).toBeGreaterThan(0);
    expect(seen.at(-1)).toBe(1);
    // Monotonic: a progress bar that goes backwards reads as a bug.
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  });

  it('surfaces a binary that is not there instead of hanging', async () => {
    process.env.LOCAL_WHISPER_PATH = '/nonexistent/whisper-cli';
    resetEnvCache();

    await expect(new LocalWhisperProvider().transcribe(request)).rejects.toThrow();
  });
});
