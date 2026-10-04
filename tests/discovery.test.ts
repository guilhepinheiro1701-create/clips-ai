/**
 * AI clip discovery.
 *
 * The end-to-end cases talk to a stand-in Ollama over real HTTP. It behaves
 * like a model would — it reads the line-numbered transcript it is sent and
 * points at the line it recognises — so these test the whole path: chunking,
 * the request (context size, schema), parsing, fitting to the duration bounds
 * and the AI's pick reaching the final clips. They do not, and cannot, say
 * anything about how good a real model's judgement is.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { buildLines, chunkLines, fitProposal, parseProposals, type TranscriptLine } from '@/ai/discovery';
import { contextFor } from '@/ai/providers/ollama';
import { HighlightService } from '@/services/highlight';
import { resetEnvCache } from '@/lib/env';
import { DEFAULT_SCORE_WEIGHTS, type ProcessingOptions, type TranscriptSegmentData } from '@/types';

function seg(index: number, start: number, end: number, text: string, speaker: string | null = 'A'): TranscriptSegmentData {
  return { index, start, end, text, speaker, confidence: 0.9 };
}

const lines = (n: number, len = 6): TranscriptLine[] =>
  Array.from({ length: n }, (_, i) => ({ id: i, start: i * len, end: i * len + len - 0.5, text: `line ${i}`, speaker: 'A', segmentIndices: [i] }));

describe('transcript lines and chunks', () => {
  it('merges fragments into lines a model can point at', () => {
    const out = buildLines([seg(0, 0, 0.8, 'Então'), seg(1, 0.8, 1.5, 'olha'), seg(2, 1.5, 7, 'isso mudou tudo.'), seg(3, 7, 12, 'Sério.')]);
    expect(out.map((l) => l.text)).toEqual(['Então olha isso mudou tudo.', 'Sério.']);
    expect(out[0].segmentIndices).toEqual([0, 1, 2]);
  });

  it('never merges across speakers', () => {
    const out = buildLines([seg(0, 0, 1, 'Oi', 'A'), seg(1, 1, 2, 'Oi', 'B')]);
    expect(out).toHaveLength(2);
  });

  it('covers the whole video in overlapping chunks', () => {
    const all = lines(200); // 20 minutes
    const chunks = chunkLines(all);
    const covered = new Set(chunks.flat().map((l) => l.id));
    expect(covered.size).toBe(200);
    expect(chunks.length).toBeGreaterThan(2);
    // Consecutive chunks share lines, so a moment on a boundary is seen whole.
    expect(chunks[1].some((l) => chunks[0].includes(l))).toBe(true);
  });

  it('keeps the number of requests bounded for very long videos', () => {
    expect(chunkLines(lines(1800)).length).toBeLessThanOrEqual(31); // 3 hours
  });
});

describe('reading the reply', () => {
  const chunk = lines(20);

  it('accepts line ids as numbers or as the "L14" labels the prompt uses', () => {
    const out = parseProposals('{"clips":[{"startLine":"L3","endLine":7,"hookLine":"L5","title":"x","hook":8,"payoff":7,"standalone":9,"emotion":6}]}', chunk);
    expect(out[0]).toMatchObject({ startLine: 3, endLine: 7, hookLine: 5 });
  });

  it('drops proposals pointing far outside the excerpt it was shown', () => {
    expect(parseProposals('{"clips":[{"startLine":3,"endLine":99,"title":"x"}]}', chunk)).toEqual([]);
  });

  it('reads a few lines past the end of the excerpt as "to the end"', () => {
    // Found running the real app: "from 22 to 28" with the transcript ending
    // at 26 was thrown away whole.
    const out = parseProposals('{"clips":[{"startLine":15,"endLine":22,"hookLine":17,"title":"x"}]}', chunk);
    expect(out[0]).toMatchObject({ startLine: 15, endLine: 19, hookLine: 17 });
  });

  it('survives prose around the JSON, swapped bounds and scores out of 100', () => {
    const out = parseProposals('Sure! {"clips":[{"startLine":9,"endLine":4,"title":"x","hook":85}]} hope this helps', chunk);
    expect(out[0]).toMatchObject({ startLine: 4, endLine: 9 });
    expect(out[0].scores.hook).toBe(8.5);
  });

  it('returns nothing, rather than guessing, for a broken reply', () => {
    expect(parseProposals('{"clips": [', chunk)).toEqual([]);
    expect(parseProposals('no json here', chunk)).toEqual([]);
  });
});

describe('fitting a proposal to the duration bounds', () => {
  const all = lines(40); // 6s lines
  const p = (startLine: number, endLine: number, hookLine: number | null = null) =>
    ({ startLine, endLine, hookLine, title: '', reason: '', scores: { hook: 5, payoff: 5, standalone: 5, emotion: 5 } });

  it('opens on the hook line the model named', () => {
    // Lines 0–14 run 89.5s; the cap is 60. Opening on the hook at line 6
    // skips the warm-up and keeps the payoff at the end.
    expect(fitProposal(p(0, 14, 6), all, { minSec: 15, maxSec: 60 })).toEqual({ startLine: 6, endLine: 14 });
    // And when the clip was not too long, too: the model said where it opens.
    expect(fitProposal(p(4, 10, 6), all, { minSec: 15, maxSec: 60 })).toEqual({ startLine: 6, endLine: 10 });
  });

  it('grows a hook-opened clip forward rather than back into the warm-up', () => {
    const fit = fitProposal(p(4, 8, 7), all, { minSec: 30, maxSec: 60 })!;
    expect(fit.startLine).toBe(7);
  });

  it('grows a too-short clip forward', () => {
    const fit = fitProposal(p(10, 11), all, { minSec: 30, maxSec: 60 })!;
    expect(fit.startLine).toBe(10);
    expect(all[fit.endLine].end - all[10].start).toBeGreaterThanOrEqual(30);
  });

  it('gives up on a moment that cannot fit', () => {
    // Five six-second lines can never make a 60-second clip.
    expect(fitProposal(p(1, 2), lines(5), { minSec: 60, maxSec: 90 })).toBeNull();
  });
});

describe('context window', () => {
  it('asks Ollama for a window that holds the prompt and the reply', () => {
    const user = 'x'.repeat(30_000); // ~10k tokens of transcript
    expect(contextFor('system', user, 1500)).toBeGreaterThanOrEqual(30_000 / 3 + 1500);
  });
});

// ---------------------------------------------------------------------------
// End to end, against a stand-in Ollama
// ---------------------------------------------------------------------------

const GOLD = 'E foi aí que eu percebi que tinha perdido tudo, e isso mudou a minha vida.';
const FILLER = [
  'Então, voltando ao que a gente estava falando antes, tem várias coisas.',
  'É, pois é, a gente conversou bastante sobre isso no começo.',
  'Enfim, tem muita coisa pra falar sobre esse assunto aqui.',
];

let server: Server;
let base = '';
let mode: 'ok' | 'fail-one' | 'missing-model' = 'ok';
const requests: Array<{ system: string; user: string; numCtx: number; format: unknown }> = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const json = JSON.parse(body);
      const system = json.messages[0].content as string;
      const user = json.messages[1].content as string;
      requests.push({ system, user, numCtx: json.options?.num_ctx, format: json.format });
      if (mode === 'missing-model') {
        res.writeHead(404).end('model "test" not found');
        return;
      }
      const discovery = system.includes('expert short-form video editor');
      if (discovery && mode === 'fail-one' && requests.filter((r) => r.system.includes('expert')).length === 1) {
        res.writeHead(500).end('out of memory');
        return;
      }
      let content = '{"segments":[]}';
      if (discovery) {
        // Point at the line holding the gold sentence, like a model reading it would.
        const hit = user.split('\n').find((l) => l.includes('perdido tudo'));
        const id = hit ? Number(/^L(\d+)/.exec(hit)![1]) : null;
        content = JSON.stringify({
          clips: id === null ? [] : [{ startLine: id - 3, endLine: id + 3, hookLine: id, title: 'A virada', reason: 'The turning point of the story.', hook: 9, payoff: 9, standalone: 9, emotion: 10 }],
        });
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ message: { content } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

const saved = { ...process.env };
afterEach(() => {
  for (const k of ['AI_PROVIDER', 'OLLAMA_MODEL', 'OLLAMA_BASE_URL']) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  resetEnvCache();
  requests.length = 0;
  mode = 'ok';
});

function useStubOllama() {
  process.env.AI_PROVIDER = 'ollama';
  process.env.OLLAMA_MODEL = 'test';
  process.env.OLLAMA_BASE_URL = base;
  resetEnvCache();
}

const options: ProcessingOptions = {
  language: 'pt', clipCount: '3', durationPreset: '30-60',
  minDurationSec: 30, maxDurationSec: 60, aspectRatio: '9:16',
  captionPreset: 'bold', intensity: 'balanced', focus: 'podcast',
  weights: DEFAULT_SCORE_WEIGHTS, applyBrandKit: false, speechActionBalance: 0,
};

/** Twenty minutes of filler with the one moment that matters at 15:00. */
function longTalk(): TranscriptSegmentData[] {
  return Array.from({ length: 200 }, (_, i) => seg(i, i * 6, i * 6 + 5.5, i === 150 ? GOLD : FILLER[i % 3]));
}

async function analyze(degraded: string[] = []) {
  return new HighlightService().analyze({
    segments: longTalk(),
    scenes: [],
    videoDurationSec: 1200,
    options,
    transcriptionConfidence: 0.9,
    onDegraded: (r) => degraded.push(r),
  });
}

describe('discovery in the analysis', () => {
  it('reads the whole transcript and puts the AI\'s pick among the clips', async () => {
    useStubOllama();
    const result = await analyze();

    const discovery = requests.filter((r) => r.system.includes('expert short-form video editor'));
    expect(discovery.length).toBeGreaterThan(2);
    // Every line of the transcript was in some request.
    const seen = new Set(discovery.flatMap((r) => [...r.user.matchAll(/^L(\d+) /gm)].map((m) => Number(m[1]))));
    expect(seen.size).toBe(buildLines(longTalk()).length);

    const pick = result.selected.find((c) => c.origin === 'ai');
    expect(pick?.title).toBe('A virada');
    expect(pick!.transcript).toContain('perdido tudo');
    // It opens on the hook line, not three lines earlier.
    expect(pick!.transcript.startsWith('E foi aí')).toBe(true);
    expect(result.discovery).toMatchObject({ proposed: expect.any(Number), selected: 1 });
  });

  it('sends a schema and a context window large enough for the prompt', async () => {
    useStubOllama();
    await analyze();
    for (const r of requests) {
      expect(r.numCtx).toBeGreaterThanOrEqual(Math.ceil((r.system.length + r.user.length) / 3));
    }
    const d = requests.find((r) => r.system.includes('expert'))!;
    expect(d.format).toMatchObject({ type: 'object', required: ['clips'] });
  });

  it('carries on when one part of the transcript fails', async () => {
    useStubOllama();
    mode = 'fail-one';
    const degraded: string[] = [];
    const result = await analyze(degraded);
    expect(degraded.some((d) => /failed on 1 of \d+ parts/.test(d))).toBe(true);
    expect(result.selected.length).toBeGreaterThan(0);
  });

  it('stops asking, and says so, when the model is not installed', async () => {
    useStubOllama();
    mode = 'missing-model';
    const degraded: string[] = [];
    const result = await analyze(degraded);
    expect(requests.filter((r) => r.system.includes('expert')).length).toBe(1);
    expect(degraded.some((d) => d.includes('could not read the transcript'))).toBe(true);
    // The built-in engine still produces clips.
    expect(result.selected.length).toBeGreaterThan(0);
  });

  it('without a model, the heuristic engine alone runs, as before', async () => {
    process.env.AI_PROVIDER = 'heuristic';
    resetEnvCache();
    const result = await analyze();
    expect(result.discovery).toBeNull();
    expect(result.selected.every((c) => c.origin !== 'ai')).toBe(true);
  });
});
