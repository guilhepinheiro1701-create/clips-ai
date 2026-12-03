/** The AI server choice (src/ai/engine.ts) and whisper's fall back to the CPU. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { resetEnvCache } from '@/lib/env';

const store = vi.hoisted(() => {
  const rows = new Map<string, string>();
  return {
    rows,
    prisma: {
      appSetting: {
        findUnique: vi.fn(async ({ where }: { where: { key: string } }) =>
          rows.has(where.key) ? { key: where.key, value: rows.get(where.key)! } : null,
        ),
        findMany: vi.fn(async ({ where }: { where: { key: { in: string[] } } }) =>
          where.key.in.filter((k) => rows.has(k)).map((k) => ({ key: k, value: rows.get(k)! })),
        ),
        deleteMany: vi.fn(async ({ where }: { where: { key: string } }) => rows.delete(where.key)),
        upsert: vi.fn(async ({ where, create }: { where: { key: string }; create: { value: string } }) => {
          rows.set(where.key, create.value);
          return { key: where.key, value: create.value };
        }),
      },
    },
  };
});
vi.mock('@/lib/db', () => ({ prisma: store.prisma }));

import { currentEngine, ollamaTarget, refreshEngine, resetEngineCache, setEngine, setMainModel } from '@/ai/engine';
import { OllamaProvider, thinkFor } from '@/ai/providers/ollama';
import { isGpuFailure } from '@/ai/providers/transcription-local';
import { CommandError } from '@/video/process';

/** Two stand-in servers; each records which model it was asked for. */
const hits: Record<'main' | 'alt', string[]> = { main: [], alt: [] };
const servers: Server[] = [];
const urls: Record<'main' | 'alt', string> = { main: '', alt: '' };

beforeAll(async () => {
  for (const name of ['main', 'alt'] as const) {
    const server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        hits[name].push(JSON.parse(raw || '{}').model);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: { content: `{"from":"${name}"}` }, done: true }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    if (typeof addr === 'object' && addr) urls[name] = `http://127.0.0.1:${addr.port}`;
    servers.push(server);
  }
});

afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise<void>((r) => s.close(() => r()))));
});

beforeEach(() => {
  hits.main = [];
  hits.alt = [];
  store.rows.clear();
  Object.assign(process.env, {
    OLLAMA_BASE_URL: urls.main,
    OLLAMA_MODEL: 'small',
    OLLAMA_NUM_GPU: '99',
    OLLAMA_ALT_BASE_URL: urls.alt,
    OLLAMA_ALT_MODEL: 'big',
    OLLAMA_ALT_LABEL: 'juntosVRAM',
  });
  resetEnvCache();
  resetEngineCache();
});

afterEach(() => {
  for (const key of ['OLLAMA_NUM_GPU', 'OLLAMA_ALT_BASE_URL', 'OLLAMA_ALT_MODEL', 'OLLAMA_ALT_LABEL']) delete process.env[key];
  resetEnvCache();
  resetEngineCache();
});

const ask = () => new OllamaProvider().completeJson({ system: 's', user: 'u', maxTokens: 50 });

describe('AI server choice', () => {
  it('uses the main server until the second one is chosen', async () => {
    expect(await ask()).toBe('{"from":"main"}');
    expect(hits.main).toEqual(['small']);

    await setEngine('alt');
    expect(await ask()).toBe('{"from":"alt"}');
    expect(hits.alt).toEqual(['big']);
    expect(new OllamaProvider().label).toContain('juntosVRAM');
    // The measured layer count belongs to the main server's card.
    expect(ollamaTarget().numGpu).toBeUndefined();
    // Its window is fixed at load: prompts are sized to it, not to OLLAMA_MAX_CTX.
    expect(new OllamaProvider().contextTokens()).toBe(8192);
    await setEngine('main');
    expect(new OllamaProvider().contextTokens()).toBe(16384);
  });

  it('reads a choice saved by another process', async () => {
    store.rows.set('aiEngine', 'alt');
    await refreshEngine();
    expect(currentEngine()).toBe('alt');
  });

  it('stays on the main server when the second one is not configured', async () => {
    store.rows.set('aiEngine', 'alt');
    delete process.env.OLLAMA_ALT_BASE_URL;
    resetEnvCache();
    await refreshEngine();
    expect(currentEngine()).toBe('main');
    expect(await ask()).toBe('{"from":"main"}');
  });
});

describe('choosing the main model', () => {
  it('sends the chosen model, without the layer count measured for the default', async () => {
    await setMainModel('gpt-oss:20b');
    expect(ollamaTarget()).toMatchObject({ model: 'gpt-oss:20b', numGpu: undefined });
    expect(await ask()).toBe('{"from":"main"}');
    expect(hits.main).toEqual(['gpt-oss:20b']);
    await setMainModel('');
    expect(ollamaTarget()).toMatchObject({ model: 'small', numGpu: 99 });
  });

  it('lets gpt-oss think a little, since it cannot stop thinking', () => {
    process.env.OLLAMA_THINK = 'false';
    resetEnvCache();
    expect(thinkFor('gpt-oss:20b')).toBe('low');
    expect(thinkFor('qwen3.5:4b')).toBe(false);
    delete process.env.OLLAMA_THINK;
    resetEnvCache();
  });
});

describe('whisper on a busy card', () => {
  const failed = (stderr: string) => new CommandError('whisper-cli exited with code 1', 'whisper-cli', 1, stderr);

  it('retries on the CPU only when the card was the problem', () => {
    expect(isGpuFailure(failed('ggml_backend_cuda_buffer_type_alloc_buffer: allocating 573 MiB on device 0: cudaMalloc failed: out of memory'))).toBe(true);
    expect(isGpuFailure(failed('CUDA error: the launch timed out and was terminated'))).toBe(true);
    // Already on the CPU: the CPU would fail the same way.
    expect(isGpuFailure(failed('ggml_cuda_init: failed to initialize CUDA\nwhisper_backend_init_gpu: no GPU found\nerror: failed to read audio'))).toBe(false);
    expect(isGpuFailure(failed('error: input file not found'))).toBe(false);
    expect(isGpuFailure(new Error('out of memory'))).toBe(false);
  });
});
