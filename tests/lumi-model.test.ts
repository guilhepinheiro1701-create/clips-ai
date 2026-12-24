import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

const target = vi.hoisted(() => ({ baseUrl: '', model: 'test', maxCtx: 4096, numGpu: undefined }));
vi.mock('@/ai/engine', () => ({ mainTarget: () => target, currentEngine: () => 'main', refreshEngine: async () => undefined }));
import { chat } from '@/agent/model';

let server: Server;
/** An Ollama that says each piece and, unless told to end, keeps talking. */
const ollama = (pieces: string[], end: boolean) => new Promise<void>((ready) => {
  server = createServer((_, res) => {
    for (const p of pieces) res.write(`${JSON.stringify({ message: { content: p } })}\n`);
    if (end) return void res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`);
    const more = setInterval(() => res.write(`${JSON.stringify({ message: { content: ' e mais' } })}\n`), 5);
    res.on('close', () => clearInterval(more));
  }).listen(0, '127.0.0.1', () => { target.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; ready(); });
});
afterEach(() => { server.closeAllConnections(); server.close(); });
const ask = (onText: (t: string) => boolean | void) => chat([{ role: 'user', content: 'oi' }], [], { think: false, slow: false, signal: new AbortController().signal, onText });

describe('the words of the model', () => {
  it('gives the whole answer', async () => {
    await ollama(['Oi', ', tudo bem?'], true);
    expect(await ask(() => undefined)).toEqual({ text: 'Oi, tudo bem?', calls: [] });
  });
  it('stops it halfway without calling that a failure', async () => {
    await ollama(['Você tem 10 mil views'], false);
    expect((await ask((t) => t.length < 40)).text).toContain('Você tem 10 mil views');
  });
});
