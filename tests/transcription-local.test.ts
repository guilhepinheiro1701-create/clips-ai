/**
 * The whisper.cpp adapter, driven by a stand-in binary.
 *
 * The model itself is not the risk — it is OpenAI's, and it either decodes or
 * it does not. What this app owns is the contract with the CLI: the flags it
 * passes, and turning token-per-row output back into segments with word
 * timings, which is what the karaoke captions are built from. A stub binary
 * exercises exactly that, without a 574 MB download.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { resetEnvCache } from '@/lib/env';
import { LocalWhisperProvider } from '@/ai/providers/transcription-local';
import { ProviderError } from '@/ai/providers/types';

const STUB = path.resolve('tests/stubs/fake-whisper.mjs');

beforeEach(() => {
  process.env.LOCAL_WHISPER_PATH = STUB;
  process.env.LOCAL_WHISPER_MODEL = '/models/ggml-large-v3-turbo-q5_0.bin';
  process.env.LOCAL_WHISPER_THREADS = '';
  process.env.LOCAL_WHISPER_BEAM_SIZE = '';
  process.env.LOCAL_WHISPER_STALL_MS = '';
  process.env.LOCAL_WHISPER_TIMEOUT_MS = '';
  delete process.env.FAKE_WHISPER_STALL_MS;
  delete process.env.FAKE_WHISPER_STEP_MS;
  delete process.env.FAKE_WHISPER_SUBWORD;
  resetEnvCache();
});

/** Capture the argv the provider hands the binary. */
async function argsUsedBy(run: () => Promise<unknown>): Promise<string[]> {
  const argsFile = `/tmp/clipforge-args-${Date.now()}-${Math.random().toString(36).slice(2)}.json`;
  process.env.FAKE_WHISPER_ARGS_OUT = argsFile;
  try {
    await run();
    const { readFileSync } = await import('node:fs');
    return JSON.parse(readFileSync(argsFile, 'utf8'));
  } finally {
    delete process.env.FAKE_WHISPER_ARGS_OUT;
    const { rmSync } = await import('node:fs');
    rmSync(argsFile, { force: true });
  }
}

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

  describe('sub-word tokens', () => {
    beforeEach(() => {
      process.env.FAKE_WHISPER_SUBWORD = '1';
    });

    it('rebuilds whole words from whisper\'s token pieces', async () => {
      const result = await new LocalWhisperProvider().transcribe(request);
      const words = result.segments.flatMap((seg) => seg.words ?? []).map((w) => w.w);

      // The captions that prompted this read "imp rensa" and "proc ur ando".
      expect(words).toEqual([
        'Tem', 'muita', 'gente', 'de', 'imprensa', 'procurando,',
        'mas', 'a', 'gente', 'construiu.',
      ]);
      expect(words.join(' ')).not.toMatch(/\bproc\b|\bur\b|\bando\b|\bimp\b|\brensa\b/);
    });

    it('spans a rejoined word from its first piece to its last', async () => {
      const result = await new LocalWhisperProvider().transcribe(request);
      const words = result.segments.flatMap((seg) => seg.words ?? []);

      // "procurando," is  proc(1450-1650) ur(1650-1750) ando(1750-1950) ,(1950-1960)
      const procurando = words.find((w) => w.w.startsWith('procurando'));
      expect(procurando).toMatchObject({ s: 1.45, e: 1.96 });

      const imprensa = words.find((w) => w.w === 'imprensa');
      expect(imprensa).toMatchObject({ s: 1.0, e: 1.45 });
    });

    it('attaches punctuation to the word it belongs to', async () => {
      const result = await new LocalWhisperProvider().transcribe(request);
      const words = result.segments.flatMap((seg) => seg.words ?? []).map((w) => w.w);
      // A lone "," as its own caption word is what the old code produced.
      expect(words).not.toContain(',');
      expect(words).not.toContain('.');
    });

    it('keeps the segment text and the karaoke words in agreement', async () => {
      const result = await new LocalWhisperProvider().transcribe(request);
      for (const segment of result.segments) {
        expect(segment.text).toBe((segment.words ?? []).map((w) => w.w).join(' '));
      }
      expect(result.fullText).toBe('Tem muita gente de imprensa procurando, mas a gente construiu.');
    });
  });

  describe('not a black box, and not single-threaded', () => {
    it('reports whisper.cpp\'s own progress as it decodes', async () => {
      const seen: number[] = [];
      await new LocalWhisperProvider().transcribe({ ...request, onProgress: (f) => seen.push(f) });

      // The stub walks 0 -> 100; every step must reach the caller, because a
      // bar that only moves at the end is what made a slow run look hung.
      expect(seen).toContain(0.25);
      expect(seen).toContain(0.5);
      expect(seen).toContain(0.75);
      expect(seen.length).toBeGreaterThanOrEqual(4);
      expect([...seen].sort((a, b) => a - b)).toEqual(seen);
      expect(seen.at(-1)).toBe(1);
    });

    it('asks whisper.cpp to print progress at all', async () => {
      const args = await argsUsedBy(() => new LocalWhisperProvider().transcribe(request));
      expect(args).toContain('-pp');
    });

    it('falls back to the CPU with the card hidden when the card is out of memory', async () => {
      process.env.FAKE_WHISPER_GPU_OOM = '1';
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const args = await argsUsedBy(() => new LocalWhisperProvider().transcribe(request));
        expect(args).toContain('-ng');
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/GPU failed .*out of memory/));
      } finally {
        delete process.env.FAKE_WHISPER_GPU_OOM;
        warn.mockRestore();
      }
    });

    it('asks for detection when the language is auto: whisper.cpp would assume English', async () => {
      const auto = await argsUsedBy(() => new LocalWhisperProvider().transcribe({ ...request, language: 'auto' }));
      expect(auto[auto.indexOf('-l') + 1]).toBe('auto');
      const pt = await argsUsedBy(() => new LocalWhisperProvider().transcribe({ ...request, language: 'pt' }));
      expect(pt[pt.indexOf('-l') + 1]).toBe('pt');
    });

    it('uses every core but one, not whisper.cpp\'s default of four', async () => {
      const args = await argsUsedBy(() => new LocalWhisperProvider().transcribe(request));
      const threads = Number(args[args.indexOf('-t') + 1]);
      const cores = (await import('node:os')).availableParallelism();
      // One is left for the web server, so the site answers while whisper runs.
      expect(threads).toBe(Math.max(1, cores - 1));
    });

    it('lets the thread count be pinned', async () => {
      process.env.LOCAL_WHISPER_THREADS = '3';
      resetEnvCache();
      const args = await argsUsedBy(() => new LocalWhisperProvider().transcribe(request));
      expect(args[args.indexOf('-t') + 1]).toBe('3');
    });

    it('leaves beam search alone unless asked, then passes it through', async () => {
      const untouched = await argsUsedBy(() => new LocalWhisperProvider().transcribe(request));
      expect(untouched).not.toContain('-bs');

      process.env.LOCAL_WHISPER_BEAM_SIZE = '1';
      resetEnvCache();
      const greedy = await argsUsedBy(() => new LocalWhisperProvider().transcribe(request));
      expect(greedy[greedy.indexOf('-bs') + 1]).toBe('1');
      expect(greedy[greedy.indexOf('-bo') + 1]).toBe('1');
    });
  });

  describe('a wedged run', () => {
    it('gives up on a stall instead of sitting there', async () => {
      process.env.LOCAL_WHISPER_STALL_MS = '1200';
      process.env.FAKE_WHISPER_STALL_MS = '30000';
      resetEnvCache();

      const started = Date.now();
      const err = await new LocalWhisperProvider().transcribe(request).catch((e) => e);
      const waited = Date.now() - started;

      expect(err).toBeInstanceOf(ProviderError);
      expect(err.code).toBe('stalled');
      // Stopped on the stall window, not on the stub's 30s lifetime.
      expect(waited).toBeLessThan(10_000);
    });

    it('does not ask the job system to retry a stall', async () => {
      process.env.LOCAL_WHISPER_STALL_MS = '1200';
      process.env.FAKE_WHISPER_STALL_MS = '30000';
      resetEnvCache();

      const err = await new LocalWhisperProvider().transcribe(request).catch((e) => e);
      // Three attempts at a deterministic stall is how one hour became three.
      expect(err.retryable).toBe(false);
      expect(err.message).toMatch(/progress/i);
    });

    it('keeps waiting while progress is still arriving', async () => {
      // Steps every 400ms with a 1.5s stall window: slow, but alive.
      process.env.LOCAL_WHISPER_STALL_MS = '1500';
      process.env.FAKE_WHISPER_STEP_MS = '400';
      resetEnvCache();

      const result = await new LocalWhisperProvider().transcribe(request);
      expect(result.segments).toHaveLength(2);
    });
  });

  it('surfaces a binary that is not there instead of hanging', async () => {
    process.env.LOCAL_WHISPER_PATH = '/nonexistent/whisper-cli';
    resetEnvCache();

    await expect(new LocalWhisperProvider().transcribe(request)).rejects.toThrow();
  });
});
