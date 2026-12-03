/**
 * The local LLM provider, exercised against a stand-in Ollama.
 *
 * A real Ollama is a 5 GB download and a GPU-dependent runtime, so what is
 * tested here is everything this app is actually responsible for: the shape of
 * the request (a wrong `format` is the difference between parseable JSON and
 * prose), the parsing of the reply, and each way the call can fail — because
 * those failures are what a user with a stopped server or an un-pulled model
 * will actually hit.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { resetEnvCache } from '@/lib/env';
import { ProviderError } from '@/ai/providers/types';
import { OllamaProvider, listOllamaModels } from '@/ai/providers/ollama';
import type { AnalyzeRequest, MetadataRequest } from '@/ai/providers/types';

let server: Server;
let baseUrl: string;
/** What the stub should answer next, and what it last received. */
let respond: (req: { url: string; body: any }) => { status: number; body: unknown };
let received: Array<{ url: string; body: any }> = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      received.push({ url: req.url ?? '', body });
      const out = respond({ url: req.url ?? '', body });
      res.writeHead(out.status, { 'content-type': 'application/json' });
      res.end(typeof out.body === 'string' ? out.body : JSON.stringify(out.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  if (typeof addr === 'object' && addr) baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

beforeEach(() => {
  received = [];
  process.env.OLLAMA_BASE_URL = baseUrl;
  process.env.OLLAMA_MODEL = 'test-model';
  process.env.OLLAMA_TIMEOUT_MS = '5000';
  process.env.AI_PROVIDER = 'ollama';
  resetEnvCache();
});

const analyzeRequest: AnalyzeRequest = {
  segments: [
    { id: 'c0', start: 0, end: 30, text: 'The one thing nobody tells you about starting out.' },
    { id: 'c1', start: 40, end: 70, text: 'And that is why the second attempt worked.' },
  ],
  language: 'en',
  focus: 'general' as AnalyzeRequest['focus'],
};

const metadataRequest: MetadataRequest = {
  transcript: 'The one thing nobody tells you about starting out is that it compounds.',
  language: 'en',
  focus: 'general' as MetadataRequest['focus'],
};

const reply = (content: unknown) => ({
  status: 200,
  body: { message: { content: typeof content === 'string' ? content : JSON.stringify(content) } },
});

describe('Ollama provider', () => {
  describe('configuration', () => {
    it('is configured only once a model is named', () => {
      expect(new OllamaProvider().isConfigured()).toBe(true);

      process.env.OLLAMA_MODEL = '';
      resetEnvCache();
      expect(new OllamaProvider().isConfigured()).toBe(false);
    });

    it('refuses to call out when no model is set, without blaming the network', async () => {
      process.env.OLLAMA_MODEL = '';
      resetEnvCache();
      respond = () => reply({ segments: [] });

      const err = await new OllamaProvider().analyzeSegments(analyzeRequest).catch((e) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err.code).toBe('not_configured');
      // Terminal: retrying cannot help until the user configures a model.
      expect(err.retryable).toBe(false);
      expect(received).toHaveLength(0);
    });
  });

  describe('request shape', () => {
    it('constrains decoding to a schema that matches what the parser reads', async () => {
      respond = () => reply({ segments: [{ id: 'c0', factors: { hook: 0.9 }, title: 'A title' }] });
      await new OllamaProvider().analyzeSegments(analyzeRequest);

      expect(received).toHaveLength(1);
      const { url, body } = received[0];
      expect(url).toBe('/api/chat');
      expect(body.model).toBe('test-model');
      // Streaming would leave the response unparseable as a single JSON body.
      expect(body.stream).toBe(true);

      // The schema is the whole reason a small model is usable here: it must
      // require the `segments` array the parser looks for.
      expect(body.format?.required).toContain('segments');
      const item = body.format.properties.segments.items;
      expect(item.required).toContain('id');
      expect(Object.keys(item.properties)).toEqual(
        expect.arrayContaining(['id', 'factors', 'title', 'hook', 'hashtags']),
      );
      // Factor hints are scores, and the pipeline treats them as 0-1.
      const hookFactor = item.properties.factors.properties.hook;
      expect(hookFactor).toMatchObject({ type: 'number', minimum: 0, maximum: 1 });

      expect(body.messages[0].role).toBe('system');
      expect(body.messages[1].content).toContain('c0');
    });

    it('asks for a metadata object with every field the caller needs', async () => {
      respond = () =>
        reply({ title: 'T', description: 'D', hook: 'H', hashtags: ['#a'], keywords: ['k'] });
      await new OllamaProvider().generateMetadata(metadataRequest);

      const { body } = received[0];
      expect(body.format.required).toEqual(
        expect.arrayContaining(['title', 'description', 'hook', 'hashtags', 'keywords']),
      );
    });

    it('judges clips cooler than it writes titles', async () => {
      respond = () => reply({ segments: [{ id: 'c0', title: 'x' }] });
      await new OllamaProvider().analyzeSegments(analyzeRequest);
      const analysisTemp = received[0].body.options.temperature;

      received = [];
      respond = () => reply({ title: 'T', description: 'D', hook: 'H', hashtags: [], keywords: [] });
      await new OllamaProvider().generateMetadata(metadataRequest);
      const metadataTemp = received[0].body.options.temperature;

      expect(analysisTemp).toBeLessThan(metadataTemp);
    });
  });

  describe('parsing', () => {
    it('reads factors, text and tags back out of a well-formed reply', async () => {
      respond = () =>
        reply({
          segments: [
            {
              id: 'c1',
              factors: { hook: 0.8, emotion: 0.6 },
              title: 'Why the second attempt worked',
              hook: 'Nobody tells you this',
              hashtags: ['#growth', 'nohash'],
              keywords: ['attempt'],
              reason: 'Self-contained turning point.',
            },
          ],
        });

      const out = await new OllamaProvider().analyzeSegments(analyzeRequest);
      expect(out).toHaveLength(1);
      expect(out[0].id).toBe('c1');
      expect(out[0].factors?.hook).toBeCloseTo(0.8);
      expect(out[0].title).toBe('Why the second attempt worked');
      // The shared parser normalises hashtags; a local model gets the same
      // treatment as a hosted one rather than its own code path.
      expect(out[0].hashtags).toEqual(['#growth', '#nohash']);
    });

    it('drops segments the model invented', async () => {
      respond = () => reply({ segments: [{ id: 'c0', title: 'real' }, { id: 'nope', title: 'made up' }] });
      const out = await new OllamaProvider().analyzeSegments(analyzeRequest);
      expect(out.map((o) => o.id)).toEqual(['c0']);
    });

    it('reports an unusable reply as a parse error rather than returning nothing', async () => {
      respond = () => reply('I think the best clip is the first one!');
      const err = await new OllamaProvider().analyzeSegments(analyzeRequest).catch((e) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err.code).toBe('parse_error');
    });
  });

  describe('failure modes', () => {
    it('names the missing model and the command that fixes it', async () => {
      respond = () => ({ status: 404, body: { error: 'model "test-model" not found, try pulling it first' } });

      const err = await new OllamaProvider().generateMetadata(metadataRequest).catch((e) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err.code).toBe('model_missing');
      expect(err.message).toContain('ollama pull test-model');
      // Retrying a model that was never downloaded only wastes the user's time.
      expect(err.retryable).toBe(false);
    });

    it('says the server is unreachable, and where it looked', async () => {
      // Port 1 is reserved and never listening.
      process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:1';
      resetEnvCache();

      const err = await new OllamaProvider().generateMetadata(metadataRequest).catch((e) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err.code).toBe('unreachable');
      expect(err.message).toContain('127.0.0.1:1');
    });

    it('treats an empty completion as an error, not as empty metadata', async () => {
      respond = () => reply('   ');
      const err = await new OllamaProvider().generateMetadata(metadataRequest).catch((e) => e);
      expect(err.code).toBe('empty_response');
    });

    it('surfaces a server-side error field', async () => {
      respond = () => ({ status: 200, body: { error: 'out of memory' } });
      const err = await new OllamaProvider().analyzeSegments(analyzeRequest).catch((e) => e);
      expect(err.message).toContain('out of memory');
    });
  });

  describe('thinking', () => {
    const thinkSentWith = async (value: string) => {
      process.env.OLLAMA_THINK = value;
      resetEnvCache();
      received = [];
      respond = () => reply({ ok: true });
      try {
        await new OllamaProvider().completeJson({ system: 's', user: 'u', maxTokens: 100 });
      } finally {
        delete process.env.OLLAMA_THINK;
        resetEnvCache();
      }
      return received[0].body.think;
    };

    it('says nothing by default, turns it off as a boolean, and passes a level through', async () => {
      expect(await thinkSentWith('')).toBeUndefined();
      expect(await thinkSentWith('false')).toBe(false);
      expect(await thinkSentWith('low')).toBe('low');
    });
  });

  describe('layers on the graphics card', () => {
    const numGpuSentWith = async (value: string) => {
      process.env.OLLAMA_NUM_GPU = value;
      resetEnvCache();
      received = [];
      respond = () => reply({ ok: true });
      try {
        await new OllamaProvider().completeJson({ system: 's', user: 'u', maxTokens: 100 });
      } finally {
        delete process.env.OLLAMA_NUM_GPU;
        resetEnvCache();
      }
      return received[0].body.options;
    };

    it('leaves it to Ollama by default and sends a measured number', async () => {
      expect(await numGpuSentWith('')).not.toHaveProperty('num_gpu');
      expect((await numGpuSentWith('24')).num_gpu).toBe(24);
    });

    it('asks again without it when the card has no room, and not for other errors', async () => {
      process.env.OLLAMA_NUM_GPU = '99';
      resetEnvCache();
      try {
        received = [];
        respond = ({ body }) =>
          body.options.num_gpu === 99
            ? { status: 500, body: { error: 'llama-server process has terminated: exit status 1: cudaMalloc failed: out of memory' } }
            : reply({ ok: true });
        expect(await new OllamaProvider().completeJson({ system: 's', user: 'u', maxTokens: 100 })).toBe('{"ok":true}');
        expect(received.map((r) => r.body.options.num_gpu)).toEqual([99, undefined]);

        received = [];
        respond = () => ({ status: 500, body: { error: 'something else broke' } });
        await expect(new OllamaProvider().completeJson({ system: 's', user: 'u', maxTokens: 100 })).rejects.toThrow(/something else/);
        expect(received).toHaveLength(1);
      } finally {
        delete process.env.OLLAMA_NUM_GPU;
        resetEnvCache();
      }
    });
  });

  describe('vision', () => {
    const frame = { data: Buffer.from('fake-jpeg'), mediaType: 'image/jpeg' as const };

    it('sends frames as base64 when the model reports the vision capability', async () => {
      respond = ({ url }) =>
        url === '/api/show' ? { status: 200, body: { capabilities: ['completion', 'vision'] } } : reply({ ok: true });
      const provider = new OllamaProvider();
      expect(await provider.supportsVision()).toBe(true);
      await provider.completeJson({ system: 's', user: 'u', maxTokens: 100, images: [frame] });
      const chat = received.find((r) => r.url === '/api/chat')!;
      expect(chat.body.messages[1].images).toEqual([Buffer.from('fake-jpeg').toString('base64')]);
      // Asked once per model, not once per request.
      await provider.completeJson({ system: 's', user: 'u', maxTokens: 100, images: [frame] });
      expect(received.filter((r) => r.url === '/api/show')).toHaveLength(1);
    });

    it('drops frames for a text-only model instead of failing the request', async () => {
      respond = ({ url }) => (url === '/api/show' ? { status: 200, body: { capabilities: ['completion'] } } : reply({ ok: true }));
      const provider = new OllamaProvider();
      expect(await provider.supportsVision()).toBe(false);
      await provider.completeJson({ system: 's', user: 'u', maxTokens: 100, images: [frame] });
      const chat = received.find((r) => r.url === '/api/chat')!;
      expect(chat.body.messages[1].images).toBeUndefined();
    });
  });

  describe('listOllamaModels', () => {
    it('lists what is installed', async () => {
      respond = () => ({ status: 200, body: { models: [{ name: 'qwen2.5:7b' }, { name: 'llama3.1:8b' }] } });
      expect(await listOllamaModels(baseUrl)).toEqual(['qwen2.5:7b', 'llama3.1:8b']);
      expect(received[0].url).toBe('/api/tags');
    });

    it('returns null when Ollama is not there, so callers can tell it apart from "none installed"', async () => {
      expect(await listOllamaModels('http://127.0.0.1:1', 500)).toBeNull();
    });
  });
});
