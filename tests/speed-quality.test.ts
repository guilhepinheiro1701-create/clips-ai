/**
 * The speed and quality round: edges on the breath, the encoder choice, the
 * sticky Ollama window, and no plan limits.
 */
import { describe, expect, it } from 'vitest';
import { settleEdges, wordsBetween } from '@/ai/edges';
import { encoderArgs, outputFps } from '@/video/encoder';
import { contextFor, resetStickyContext, stickyContextFor } from '@/ai/providers/ollama';
import { hostLimits, NO_LIMIT, publicLimits } from '@/lib/limits';
import type { EnergyEnvelope } from '@/video/audio-energy';
import type { TranscriptSegmentData, TranscriptWord } from '@/types';

/** 20 Hz loudness: loud while a word is spoken, near silent between words. */
function envelopeFor(words: TranscriptWord[], durationSec: number): EnergyEnvelope {
  const hz = 20;
  const values = new Float32Array(Math.ceil(durationSec * hz));
  for (let i = 0; i < values.length; i++) {
    const t = i / hz;
    values[i] = words.some((w) => t >= w.s && t <= w.e) ? 0.8 : 0.02 + 0.01 * Math.abs(Math.sin(i));
  }
  return { values, hz, startSec: 0 } as EnergyEnvelope;
}

const words: TranscriptWord[] = [
  { w: 'so', s: 9.1, e: 9.5 },
  { w: 'then', s: 10.2, e: 10.6 },
  { w: 'he', s: 10.7, e: 10.9 },
  { w: 'jumped', s: 11.0, e: 11.6 },
  { w: 'off', s: 29.0, e: 29.4 },
  { w: 'the', s: 29.5, e: 29.7 },
  { w: 'bridge', s: 29.8, e: 30.5 },
  { w: 'wow', s: 31.3, e: 31.8 },
];

describe('settling the edges of a cut', () => {
  it('opens on the breath before the first word and closes on the one after the last', () => {
    const energy = envelopeFor(words, 40);
    // Cut 0.2 s late into "then" and 0.3 s early in "bridge".
    const out = settleEdges({ start: 10.4, end: 30.2 }, words, energy, { start: 0, end: 40 });
    // "then" is mostly inside: taken whole, entered from the quiet after "so".
    expect(out.start).toBeGreaterThanOrEqual(9.5);
    expect(out.start).toBeLessThan(10.2);
    // "bridge" is taken whole and the clip leaves before "wow" starts.
    expect(out.end).toBeGreaterThan(30.5);
    expect(out.end).toBeLessThan(31.3);
  });

  it('leaves out a word the edge cut mostly off', () => {
    const long: TranscriptWord[] = [{ w: 'incredibly', s: 4.0, e: 5.2 }, { w: 'good', s: 5.4, e: 5.8 }, { w: 'end', s: 20, e: 20.4 }];
    const out = settleEdges({ start: 5.0, end: 20.5 }, long, undefined, { start: 0, end: 60 });
    // Only 0.2 s of "incredibly" is inside: start on "good" instead.
    expect(out.start).toBeGreaterThanOrEqual(5.2);
    expect(out.start).toBeLessThan(5.4);
  });

  it('never leaves its bounds and keeps a window it cannot read', () => {
    const out = settleEdges({ start: 10.4, end: 30.2 }, words, undefined, { start: 10.3, end: 30.3 });
    expect(out.start).toBeGreaterThanOrEqual(10.3);
    expect(out.end).toBeLessThanOrEqual(30.3);
    expect(settleEdges({ start: 3, end: 8 }, [], undefined, { start: 0, end: 60 })).toEqual({ start: 3, end: 8 });
  });

  it('collects the timed words of the segments around a window', () => {
    const segments: TranscriptSegmentData[] = [
      { index: 0, start: 9, end: 12, text: 'so then he jumped', speaker: null, confidence: 1, words: words.slice(0, 4) },
      { index: 1, start: 29, end: 32, text: 'off the bridge wow', speaker: null, confidence: 1, words: words.slice(4) },
    ];
    expect(wordsBetween(segments, 28, 40).map((w) => w.w)).toEqual(['off', 'the', 'bridge', 'wow']);
  });
});

describe('the encoder', () => {
  it('speaks each encoder its own quality language', () => {
    expect(encoderArgs('libx264', { quality: 'final' })).toEqual(expect.arrayContaining(['libx264', '-crf', '20', 'high']));
    const nvenc = encoderArgs('h264_nvenc', { quality: 'final', crf: 20 });
    expect(nvenc).toEqual(expect.arrayContaining(['h264_nvenc', '-cq', '20', '-b:v', '0']));
    expect(encoderArgs('h264_amf', { quality: 'final', crf: 20 })).toEqual(expect.arrayContaining(['-qp_i', '19', '-qp_p', '21']));
    expect(encoderArgs('h264_qsv', { quality: 'proxy' })).toEqual(expect.arrayContaining(['-global_quality', '30', 'nv12']));
  });

  it('keeps 60 fps for a 60 fps source', () => {
    expect(outputFps(59.94)).toBe(60);
    expect(outputFps(30)).toBe(30);
    expect(outputFps(0)).toBe(30);
  });
});

describe('the Ollama context window', () => {
  it('grows when a prompt needs more and never shrinks back (a new size reloads the model)', () => {
    resetStickyContext();
    const small = stickyContextFor('s', 'u', 500);
    expect(small).toBe(8192); // OLLAMA_NUM_CTX floor
    const big = stickyContextFor('s', 'x'.repeat(40_000), 1500);
    expect(big).toBeGreaterThan(small);
    expect(stickyContextFor('s', 'u', 500)).toBe(big);
    expect(contextFor('s', 'u', 500)).toBe(4096);
    resetStickyContext();
  });
});

describe('no plans', () => {
  it('has no limits unless .env sets one', () => {
    expect(hostLimits()).toEqual({ maxUploadBytes: NO_LIMIT, maxVideoDurationSec: NO_LIMIT });
    expect(publicLimits()).toEqual({ maxUploadBytes: null, maxVideoDurationSec: null });
  });
});

describe('whisper.cpp flash attention', () => {
  it('asks for it only from a build that has the flag and does not already default to it', async () => {
    const { wantsFlashFlag } = await import('@/ai/providers/transcription-local');
    expect(wantsFlashFlag('  -fa,       --flash-attn        [false  ] flash attention')).toBe(true);
    expect(wantsFlashFlag('  -fa,       --flash-attn        [true   ] enable\n  -nfa,      --no-flash-attn     [false  ] disable')).toBe(false);
    expect(wantsFlashFlag('  -ml N,     --max-len N         [0      ] maximum segment length')).toBe(false);
  });
});

describe('Ollama on a slow machine', () => {
  it('waits as long as the reply keeps coming, fails only on silence, and says where the model runs', async () => {
    const { createServer } = await import('node:http');
    const { resetEnvCache } = await import('@/lib/env');
    const { OllamaProvider, ollamaHealth, lastOllamaSpeed } = await import('@/ai/providers/ollama');
    let mode: 'slow' | 'stall' = 'slow';
    const server = createServer((req, res) => {
      if (req.url === '/api/ps') {
        return void res.end(JSON.stringify({ models: [{ name: 'slow-model:latest', model: 'slow-model:latest', size: 8e9, size_vram: 4e9 }] }));
      }
      req.resume();
      req.on('end', async () => {
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        const parts = ['{"title":', '"a slow', ' but whole', ' answer"}'];
        for (const [k, p] of parts.entries()) {
          res.write(JSON.stringify({ message: { content: p }, done: false }) + '\n');
          await new Promise((r) => setTimeout(r, mode === 'stall' && k === 0 ? 1500 : 120));
          if (res.destroyed) return;
        }
        res.end(JSON.stringify({ message: { content: '' }, done: true, eval_count: 100, eval_duration: 20e9, prompt_eval_count: 1000, prompt_eval_duration: 2e9 }) + '\n');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const saved = { ...process.env };
    try {
      Object.assign(process.env, { OLLAMA_BASE_URL: base, OLLAMA_MODEL: 'slow-model', OLLAMA_TIMEOUT_MS: '400', AI_PROVIDER: 'ollama' });
      resetEnvCache();
      const provider = new OllamaProvider();
      // ~500 ms in all, longer than the 400 ms limit, but never silent for long.
      expect(await provider.completeJson({ system: 's', user: 'u', maxTokens: 100 })).toBe('{"title":"a slow but whole answer"}');
      expect(lastOllamaSpeed()).toEqual({ readPerSec: 500, writePerSec: 5 });

      mode = 'stall';
      const err = await provider.completeJson({ system: 's', user: 'u', maxTokens: 100 }).catch((e) => e);
      expect(err.code).toBe('timeout');
      expect(err.message).toMatch(/stopped answering/);

      const health = (await ollamaHealth(base))!;
      expect(health.text).toContain('50% on the GPU');
      expect(health.text).toContain('writes 5 tokens/s');
      expect(health.slow).toBe(true);
      expect(health.advice).toMatch(/smaller model/);
    } finally {
      process.env = saved;
      resetEnvCache();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe('freeing the GPU for whisper', () => {
  it('asks Ollama to unload the model, and shrugs when Ollama is not there', async () => {
    const { createServer } = await import('node:http');
    const { resetEnvCache } = await import('@/lib/env');
    const { unloadOllamaModel } = await import('@/ai/providers/ollama');
    const seen: Array<{ url?: string; body: string }> = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        seen.push({ url: req.url, body });
        res.end('{"done":true,"done_reason":"unload"}');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const saved = { ...process.env };
    try {
      process.env.OLLAMA_MODEL = 'qwen2.5vl:7b';
      resetEnvCache();
      expect(await unloadOllamaModel(base)).toBe(true);
      expect(seen[0].url).toBe('/api/generate');
      expect(JSON.parse(seen[0].body)).toEqual({ model: 'qwen2.5vl:7b', keep_alive: 0 });
      expect(await unloadOllamaModel('http://127.0.0.1:1')).toBe(false);
    } finally {
      process.env = saved;
      resetEnvCache();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
