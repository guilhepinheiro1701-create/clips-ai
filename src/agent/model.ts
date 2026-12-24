/**
 * One streamed turn of the model on this machine's own Ollama. Always the
 * local one: the conversation never leaves the server, whatever engine
 * Ajustes > IA picked for judging clips.
 */
import 'server-only';
import { env } from '@/lib/env';
import { prisma } from '@/lib/db';
import { currentEngine, mainTarget, refreshEngine } from '@/ai/engine';
import { callsIn } from './writer';
import { OUT_OF_MEMORY, holdContext, thinkFor } from '@/ai/providers/ollama';

export interface ChatTurn { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_calls?: ToolCall[]; tool_name?: string }
export interface ToolCall { id?: string; function: { name: string; arguments: Record<string, unknown> } }

const FIRST_WORD_MS = 240_000;
const STALL_MS = 90_000;

export class LumiOffline extends Error {}

/** Ollama's model process died under the answer, usually for lack of memory. The next request starts a new one. */
const DIED = /unexpected EOF|runner (process )?(has )?(terminated|stopped|crashed)|terminated|other side closed|connection reset/i;

/** The card is taken by a transcription or a render: loading the model there too would break one of them. */
export async function cardBusy(): Promise<boolean> {
  const [steps, renders] = await Promise.all([
    prisma.jobStep.findMany({ where: { status: 'RUNNING', job: { status: 'RUNNING' } }, select: { key: true } }),
    prisma.renderJob.count({ where: { status: 'RUNNING' } }),
  ]);
  return renders > 0 || steps.some((s) => /^(transcribe|vod_scan)$/.test(s.key));
}

export async function modelReady(): Promise<{ ready: boolean; model: string; why: string | null }> {
  await refreshEngine();
  const { baseUrl, model } = mainTarget();
  if (!model) return { ready: false, model: '', why: 'Nenhum modelo local escolhido. Escolha um em Ajustes > IA.' };
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/show`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }), signal: AbortSignal.timeout(5000) });
    if (res.status === 404) return { ready: false, model, why: `O modelo ${model} não está instalado no Ollama.` };
    const caps = ((await res.json()) as { capabilities?: string[] }).capabilities;
    if (caps && !caps.includes('tools')) return { ready: false, model, why: `O modelo ${model} não sabe usar ferramentas. Escolha outro em Ajustes > IA, como o qwen3.5:4b.` };
    return { ready: res.ok, model, why: res.ok ? null : 'O Ollama respondeu com erro.' };
  } catch {
    return { ready: false, model, why: 'O Ollama não está respondendo. Veja se ele está ligado.' };
  }
}

/** Is the model in memory? If not, the first word takes much longer, and the owner should know why. */
export async function awake(): Promise<boolean> {
  try {
    const { baseUrl, model } = mainTarget();
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/ps`, { signal: AbortSignal.timeout(2000) });
    return ((await res.json()) as { models?: Array<{ name?: string; model?: string }> }).models?.some((m) => m.name === model || m.model === model || m.name === `${model}:latest`) ?? true;
  } catch {
    return true;
  }
}

export async function chat(messages: ChatTurn[], tools: unknown[], o: { think: boolean; slow: boolean; signal: AbortSignal; /** The words so far; false stops the model there. */ onText: (text: string) => boolean | void; onThought?: () => void; temperature?: number }): Promise<{ text: string; calls: ToolCall[] }> {
  await refreshEngine();
  const target = mainTarget();
  const run = async (numGpu: number | undefined) => {
    const quiet = new AbortController();
    let timer = setTimeout(() => quiet.abort(), FIRST_WORD_MS);
    let text = '';
    const calls: ToolCall[] = [];
    let enough = false;
    try {
      const res = await fetch(`${target.baseUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.any([o.signal, quiet.signal]),
        body: JSON.stringify({
          model: target.model,
          messages,
          tools: tools.length ? tools : undefined,
          stream: true,
          think: o.think ? true : (thinkFor(target.model) ?? false),
          // When another engine judges the clips, nobody else frees the card before a transcription.
          keep_alive: currentEngine() === 'main' ? env.OLLAMA_KEEP_ALIVE || undefined : '45s',
          options: { temperature: o.temperature ?? 0.3, num_ctx: holdContext(target.maxCtx), num_predict: o.think ? 4000 : 1600, num_gpu: numGpu },
        }),
      }).catch((err: Error) => { if (o.signal.aborted || quiet.signal.aborted) throw err; throw new LumiOffline('O Ollama não está respondendo. Veja se ele está ligado.'); });
      if (!res.ok) throw new Error((await res.text().catch(() => '')) || `Ollama ${res.status}`);
      let pending = '';
      const decoder = new TextDecoder();
      const take = (line: string) => {
        if (!line.trim()) return;
        const chunk = JSON.parse(line) as { message?: { content?: string; thinking?: string; tool_calls?: ToolCall[] }; error?: string; done_reason?: string };
        if (chunk.error) throw new Error(chunk.error);
        if (chunk.message?.tool_calls) calls.push(...chunk.message.tool_calls);
        if (chunk.message?.thinking) o.onThought?.();
        if (chunk.message?.content) { text += chunk.message.content; if (o.onText(text) === false) enough = true; }
        if (chunk.done_reason === 'length') text = `${text.trimEnd()}…`;
      };
      for await (const piece of res.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer);
        timer = setTimeout(() => quiet.abort(), STALL_MS);
        pending += decoder.decode(piece, { stream: true });
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        lines.forEach(take);
        if (enough) { quiet.abort(); break; }
      }
      if (enough) return { text: text.trim(), calls };
      take(pending);
      return { text: text.trim(), calls: calls.length ? calls : callsIn(text) };
    } catch (err) {
      // Leaving the stream early makes it fail; that was asked for.
      if (enough) return { text: text.trim(), calls };
      if (quiet.signal.aborted && !o.signal.aborted) throw new Error('O modelo parou de responder. Tente de novo.');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };
  const first = o.slow ? 0 : target.numGpu;
  try {
    return await run(first);
  } catch (err) {
    const said = (err as Error).message;
    const died = DIED.test(said);
    if (o.signal.aborted || err instanceof LumiOffline || (!died && (first === undefined || !OUT_OF_MEMORY.test(said)))) throw err;
    // Another app holds part of the card: Ollama's own split is slower, but answers.
    try {
      return await run(first === 0 ? 0 : undefined);
    } catch (again) {
      if (o.signal.aborted || again instanceof LumiOffline) throw again;
      console.warn('[lumi] the model failed twice:', said, '/', (again as Error).message);
      throw new Error('O modelo caiu duas vezes, provavelmente por falta de memória. Espere um pouco e pergunte de novo.');
    }
  }
}
