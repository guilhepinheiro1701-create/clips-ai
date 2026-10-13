/**
 * The Anthropic provider, through the real SDK, against a stand-in API.
 *
 * What matters is the request current Claude models accept — no assistant
 * prefill, no temperature, a strict schema, room for thinking — and how each
 * kind of reply (refusal, truncation, an HTTP error) comes back to the pipeline.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { resetEnvCache } from '@/lib/env';
import { ProviderError, type AnalyzeRequest } from '@/ai/providers/types';
import { AnthropicProvider, jsonFromText, modelTraits } from '@/ai/providers/anthropic';
import { toStrictSchema } from '@/ai/providers/schema';

let server: Server;
let baseUrl: string;
let respond: (body: any) => { status: number; body: unknown };
let received: Array<{ url: string; headers: Record<string, unknown>; body: any }> = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      received.push({ url: req.url ?? '', headers: req.headers, body });
      const out = respond(body);
      res.writeHead(out.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  if (typeof addr === 'object' && addr) baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  process.env.ANTHROPIC_API_KEY = '';
  resetEnvCache();
});

beforeEach(() => {
  received = [];
  process.env.ANTHROPIC_API_KEY = 'test-key';
  process.env.ANTHROPIC_BASE_URL = baseUrl;
  process.env.ANTHROPIC_TEXT_MODEL = 'claude-opus-5-5';
  resetEnvCache();
});

const message = (text: string, stop_reason = 'end_turn') => ({
  status: 200,
  body: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text }],
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  },
});

const analyzeRequest: AnalyzeRequest = {
  segments: [{ id: 'c0', start: 0, end: 30, text: 'The one thing nobody tells you.' }],
  language: 'en',
  focus: 'general' as AnalyzeRequest['focus'],
};

describe('Anthropic provider', () => {
  it('sends what current models accept: no prefill, no temperature, a strict schema, low effort', async () => {
    respond = () => message(JSON.stringify({ segments: [{ id: 'c0', factors: { hook: 0.8 }, title: 'T' }] }));
    const out = await new AnthropicProvider().analyzeSegments(analyzeRequest);
    expect(out[0].title).toBe('T');

    const { url, headers, body } = received[0];
    expect(url).toBe('/v1/messages?beta=true');
    expect(headers['x-api-key']).toBe('test-key');
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].role).toBe('user');
    expect(body.temperature).toBeUndefined();
    expect(body.output_config.effort).toBe('low');
    expect(body.output_config.format.type).toBe('json_schema');
    const schema = body.output_config.format.schema;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.segments.items.additionalProperties).toBe(false);
    // Strict schemas reject numeric bounds; the parser clamps instead.
    expect(JSON.stringify(schema)).not.toContain('minimum');
    // Thinking spends output tokens before the answer.
    expect(body.max_tokens).toBeGreaterThan(4000);
  });

  it('turns on server-side fallbacks only for the models and endpoint that have them', () => {
    expect(modelTraits('claude-opus-5-5', 'https://api.anthropic.com').serverFallback).toBe(true);
    expect(modelTraits('claude-opus-5-5', 'http://127.0.0.1:9').serverFallback).toBe(false);
    expect(modelTraits('claude-haiku-5-5', 'https://api.anthropic.com').serverFallback).toBe(false);
    expect(modelTraits('claude-opus-5', 'https://api.anthropic.com').serverFallback).toBe(true);
    expect(modelTraits('claude-sonnet-4-20250514', 'https://api.anthropic.com')).toEqual({ current: false, structured: false, serverFallback: false });
    expect(modelTraits('claude-haiku-4-5', 'https://api.anthropic.com')).toMatchObject({ current: false, structured: true });
  });

  it('keeps temperature and asks for JSON in words on an older model', async () => {
    process.env.ANTHROPIC_TEXT_MODEL = 'claude-3-5-haiku-latest';
    resetEnvCache();
    respond = () => message('Here you go:\n```json\n{"title":"T","description":"D","hook":"H","hashtags":[],"keywords":[]}\n```');
    const meta = await new AnthropicProvider().generateMetadata({ transcript: 'x', language: 'en', focus: 'general' as never });
    expect(meta.title).toBe('T');
    const { body } = received[0];
    expect(body.temperature).toBe(0.7);
    expect(body.output_config).toBeUndefined();
    expect(body.system[0].text).toContain('single JSON object');
  });

  it('attaches frames as base64 image blocks ahead of the text', async () => {
    respond = () => message('{"ok":true}');
    await new AnthropicProvider().completeJson({
      system: 's',
      user: 'look',
      maxTokens: 200,
      images: [{ data: Buffer.from('jpg'), mediaType: 'image/jpeg' }],
    });
    const content = received[0].body.messages[0].content;
    expect(content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from('jpg').toString('base64') } });
    expect(content[1]).toEqual({ type: 'text', text: 'look' });
  });

  it('reports a refusal and a truncated answer as errors, not as empty results', async () => {
    respond = () => message('', 'refusal');
    const refused = await new AnthropicProvider().completeJson({ system: 's', user: 'u', maxTokens: 10 }).catch((e) => e);
    expect(refused).toBeInstanceOf(ProviderError);
    expect(refused.code).toBe('refusal');

    respond = () => message('', 'max_tokens');
    const cut = await new AnthropicProvider().completeJson({ system: 's', user: 'u', maxTokens: 10 }).catch((e) => e);
    expect(cut.message).toContain('ran out of tokens');
  });

  it('marks a bad key terminal', async () => {
    respond = () => ({ status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } });
    const err = await new AnthropicProvider().completeJson({ system: 's', user: 'u', maxTokens: 10 }).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.code).toBe('http_401');
    expect(err.retryable).toBe(false);
  });

  it('does not call out without a key', async () => {
    process.env.ANTHROPIC_API_KEY = '';
    resetEnvCache();
    const err = await new AnthropicProvider().completeJson({ system: 's', user: 'u', maxTokens: 10 }).catch((e) => e);
    expect(err.code).toBe('not_configured');
    expect(received).toHaveLength(0);
  });
});

describe('strict schema and reply cleanup', () => {
  it('closes every object and strips bounds', () => {
    const strict = toStrictSchema({
      type: 'object',
      properties: { a: { type: 'number', minimum: 0, maximum: 1 }, b: { type: 'array', items: { type: 'object', properties: { c: { type: 'string', maxLength: 9 } } } }, d: { type: 'object' } },
    }) as any;
    expect(strict.additionalProperties).toBe(false);
    expect(strict.properties.a).toEqual({ type: 'number' });
    expect(strict.properties.b.items.additionalProperties).toBe(false);
    expect(strict.properties.b.items.properties.c).toEqual({ type: 'string' });
    expect(strict.properties.d).toEqual({ type: 'object', additionalProperties: false, properties: {} });
  });

  it('pulls the JSON object out of fences and prose', () => {
    expect(jsonFromText('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(jsonFromText('Sure! {"a":{"b":2}} hope that helps')).toBe('{"a":{"b":2}}');
    expect(jsonFromText('{"a":1}')).toBe('{"a":1}');
  });
});
