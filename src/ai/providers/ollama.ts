/**
 * Local LLM provider, through Ollama.
 *
 * This is the offline counterpart to the OpenAI and Anthropic providers: same
 * prompts, same parsers, no network beyond the machine it runs on. Ollama is
 * the target rather than llama.cpp directly because it installs in one click
 * on Windows and macOS, manages the model files itself, and speaks a stable
 * HTTP API — so there is no binary for this app to locate or version.
 *
 * The one thing that genuinely differs from a hosted frontier model is
 * obedience to output format. A 7B model asked for JSON will happily wrap it
 * in prose or invent fields. Ollama can constrain decoding to a JSON schema,
 * so the shape is enforced by the runtime instead of hoped for in a prompt —
 * which is what makes a small local model usable here at all.
 */
import { env } from '@/lib/env';
import { meterTokens } from '@/ai/meter';
import { mainModel, ollamaTarget, refreshEngine } from '@/ai/engine';
import {
  ProviderError,
  type AIProvider,
  type AnalysisSegmentOutput,
  type AnalyzeRequest,
  type JsonCompletionRequest,
  type MetadataRequest,
  type MetadataResponse,
  type RequestImage,
} from './types';
import {
  ANALYZE_SYSTEM_PROMPT,
  LLM_JUDGED_FACTORS,
  METADATA_SYSTEM_PROMPT,
  buildAnalyzeUserPrompt,
  buildMetadataUserPrompt,
  parseAnalyzeResponse,
  parseMetadataResponse,
} from './prompts';
import { ANALYZE_SCHEMA, METADATA_SCHEMA } from './schema';

interface OllamaChatResponse {
  message?: { content?: string };
  error?: string;
  done?: boolean;
  prompt_eval_count?: number;
  prompt_eval_duration?: number;
  eval_count?: number;
  eval_duration?: number;
}

/**
 * OLLAMA_THINK for a model. gpt-oss cannot stop thinking, only think less:
 * "false" (or nothing) becomes its lowest level for it.
 */
export function thinkFor(model: string): boolean | 'low' | 'medium' | 'high' | undefined {
  const t = env.OLLAMA_THINK;
  if (/^gpt-oss/i.test(model)) return t === 'medium' || t === 'high' ? t : 'low';
  return t === '' ? undefined : t === 'false' ? false : t;
}

/** How Ollama and llama.cpp say a model did not fit in the card's memory. */
export const OUT_OF_MEMORY = /out of memory|cudaMalloc|failed to allocate|insufficient memory|unable to allocate|requires more system memory|exit status|unable to load model/i;

/** No new word for this long, once a reply has started, means Ollama is stuck. */
const STALL_MS = 120_000;

/** How fast the last finished call went: tokens read and written per second. */
export interface OllamaSpeed {
  readPerSec: number | null;
  writePerSec: number | null;
}
let lastSpeed: OllamaSpeed | null = null;

function recordStats(chunk: OllamaChatResponse) {
  const rate = (n?: number, ns?: number) => (n && ns && ns > 0 ? Math.round((n / ns) * 1e9 * 10) / 10 : null);
  const speed = { readPerSec: rate(chunk.prompt_eval_count, chunk.prompt_eval_duration), writePerSec: rate(chunk.eval_count, chunk.eval_duration) };
  if (speed.readPerSec !== null || speed.writePerSec !== null) lastSpeed = speed;
}

/** Tests only. */
export function lastOllamaSpeed(): OllamaSpeed | null {
  return lastSpeed;
}

/**
 * The context window to ask Ollama for.
 *
 * Ollama's default window is small (2048 tokens on many installs), and a
 * longer prompt is not rejected — it is cut from the *front*, which is where
 * the instructions are. The clip-grading prompt was already past that; the
 * model was answering without having seen what it was asked to do. Size the
 * window to the prompt, with room for the reply, in steps Ollama can reuse.
 *
 * The window is sticky: it grows when a prompt needs more and never shrinks
 * back. Ollama reloads the whole model whenever `num_ctx` changes, so a run
 * that alternated between an 8k frame-watching call and a 16k judging call
 * paid a model load — seconds to tens of seconds — on almost every request.
 */
const CONTEXT_STEPS = [4096, 8192, 12288, 16384, 24576, 32768];
let stickyContext = 0;

export function contextFor(system: string, user: string, maxTokens: number, floor = 0): number {
  // ~3 characters per token is conservative for mixed English/Portuguese text.
  const needed = Math.max(floor, Math.ceil((system.length + user.length) / 3) + maxTokens + 256);
  return CONTEXT_STEPS.find((size) => needed <= size) ?? 32768;
}

/** The window for the next call: what it needs, but never smaller than the last one. */
export function stickyContextFor(system: string, user: string, maxTokens: number): number {
  const max = ollamaTarget().maxCtx;
  stickyContext = Math.min(max, Math.max(stickyContext, contextFor(system, user, maxTokens, env.OLLAMA_NUM_CTX)));
  return stickyContext;
}

/** Widen the window to what a conversation with tools needs, for every later call too, so neither side reloads the model. */
export function holdContext(size: number): number {
  stickyContext = Math.max(stickyContext, size);
  return stickyContext;
}

/** Tests only. */
export function resetStickyContext() {
  stickyContext = 0;
}

export class OllamaProvider implements AIProvider {
  readonly id = 'ollama';
  /** Set only for the finalists' model (OLLAMA_FINAL_MODEL), on the main server. */
  private readonly fixedModel: string | undefined;

  constructor(model?: string) {
    this.fixedModel = model && model !== env.OLLAMA_MODEL ? model : undefined;
  }

  /** The model this instance talks to: the chosen engine's (src/ai/engine.ts), or the finalists'. */
  get model(): string {
    return this.fixedModel ?? ollamaTarget().model;
  }

  private get baseUrl(): string {
    return (this.fixedModel ? env.OLLAMA_BASE_URL : ollamaTarget().baseUrl).replace(/\/$/, '');
  }

  get label(): string {
    if (this.fixedModel) return `Local model (Ollama, ${this.fixedModel})`;
    const target = ollamaTarget();
    return target.engine === 'alt' ? `Local model (${target.label}, ${target.model})` : 'Local model (Ollama)';
  }

  /**
   * Configured means a model was named. Reachability is deliberately not part
   * of this: it cannot be checked synchronously, and treating a stopped Ollama
   * as "unconfigured" would silently downgrade a machine the user set up on
   * purpose. A failed call surfaces as a provider error instead, and the
   * pipeline falls back to its heuristics for that run.
   */
  isConfigured(): boolean {
    return Boolean(this.model);
  }

  private vision: { key: string; can: Promise<boolean> } | null = null;

  /** What `contextFor` will ask for at most: OLLAMA_MAX_CTX, or the second server's window. */
  contextTokens(): number {
    return this.fixedModel ? Math.max(4096, Math.min(32_768, env.OLLAMA_MAX_CTX || 16_384)) : ollamaTarget().maxCtx;
  }

  /**
   * Whether the configured model takes images. Ollama reports this per model
   * as a "vision" capability (`/api/show`); the answer is cached for the
   * model name, and anything other than a clear yes — an old Ollama without
   * capabilities, a stopped server — counts as no, so a request never fails
   * for having frames attached.
   */
  supportsVision(): Promise<boolean> {
    const model = this.model;
    if (!model) return Promise.resolve(false);
    const key = `${this.baseUrl} ${model}`;
    if (this.vision?.key !== key) {
      const can = fetch(`${this.baseUrl}/api/show`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model }),
        signal: AbortSignal.timeout(5000),
      })
        .then(async (res) => (res.ok ? ((await res.json()) as { capabilities?: string[] }) : {}))
        .then((json: { capabilities?: string[] }) => Boolean(json.capabilities?.includes('vision')))
        .catch(() => false);
      this.vision = { key, can };
    }
    return this.vision.can;
  }

  private async chat(system: string, user: string, schema: unknown, temperature: number, maxTokens = 2048, images: RequestImage[] = []): Promise<string> {
    await refreshEngine();
    const numGpu = this.fixedModel ? (env.OLLAMA_NUM_GPU > 0 ? env.OLLAMA_NUM_GPU : undefined) : ollamaTarget().numGpu;
    try {
      return await this.chatOnce(system, user, schema, temperature, maxTokens, images, numGpu);
    } catch (err) {
      // OLLAMA_NUM_GPU asks for more of the card than Ollama would take on its
      // own. When another app holds part of it, that load fails; Ollama's own
      // split (the rest on the CPU) is slower but still an answer.
      if (numGpu === undefined || !(err instanceof ProviderError) || !OUT_OF_MEMORY.test(err.message)) throw err;
      console.warn(`[ollama] ${numGpu} layers on the GPU did not fit (${err.message.slice(0, 160)}); letting Ollama choose`);
      return this.chatOnce(system, user, schema, temperature, maxTokens, images, undefined);
    }
  }

  private async chatOnce(
    system: string,
    user: string,
    schema: unknown,
    temperature: number,
    maxTokens: number,
    images: RequestImage[],
    numGpu: number | undefined,
  ): Promise<string> {
    if (!this.isConfigured()) {
      throw new ProviderError(
        'OLLAMA_MODEL is not set — run `npm run setup:ai` to configure a local model',
        this.id,
        'not_configured',
        false,
      );
    }

    const url = `${this.baseUrl}/api/chat`;
    // No shared retry helper here: a local generation can run for minutes, and
    // retrying it three times on a slow machine wastes far more time than it
    // ever recovers. One attempt, one clear error.
    //
    // The reply is streamed, and what is timed is *silence*, not the whole
    // call. A fixed limit on the whole call threw away every answer a slow
    // machine was still writing — minutes of work, every time, after which
    // the pipeline fell back to its heuristics anyway. Now a call may take as
    // long as it keeps producing; it fails only when Ollama goes quiet: no
    // first word within OLLAMA_TIMEOUT_MS (loading the model and reading the
    // prompt), or no new word for STALL_MS after that.
    const controller = new AbortController();
    let phase: 'start' | 'stall' = 'start';
    let timer: NodeJS.Timeout | null = null;
    const arm = (ms: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), ms);
    };
    const stallMs = Math.min(env.OLLAMA_TIMEOUT_MS, STALL_MS);
    const timeoutError = () =>
      new ProviderError(
        phase === 'start'
          ? `Ollama did not start answering within ${Math.round(env.OLLAMA_TIMEOUT_MS / 1000)}s`
          : `Ollama stopped answering for ${Math.round(stallMs / 1000)}s in the middle of a reply`,
        this.id,
        'timeout',
      );
    arm(env.OLLAMA_TIMEOUT_MS);

    try {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            model: this.model,
            stream: true,
            format: schema,
            messages: [
              { role: 'system', content: system },
              images.length > 0
                ? { role: 'user', content: user, images: images.map((i) => i.data.toString('base64')) }
                : { role: 'user', content: user },
            ],
            think: thinkFor(this.model),
            keep_alive: env.OLLAMA_KEEP_ALIVE || undefined,
            options: {
              temperature,
              num_ctx: stickyContextFor(system, user, maxTokens),
              num_predict: maxTokens,
              num_gpu: numGpu,
            },
          }),
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw timeoutError();
        throw new ProviderError(`Could not reach ${this.label} at ${this.baseUrl} — is it running?`, this.id, 'unreachable');
      }

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        // A missing model is the single most common failure and is not worth
        // retrying, so it gets its own message and is marked terminal.
        const missingModel = res.status === 404 || /not found|no such model/i.test(body);
        throw new ProviderError(
          missingModel
            ? `Ollama has no model named "${this.model}" — pull it with: ollama pull ${this.model}`
            : `Ollama returned ${res.status}: ${body.slice(0, 200)}`,
          this.id,
          missingModel ? 'model_missing' : 'http_error',
          !missingModel,
        );
      }

      let text = '';
      let raw = '';
      let pending = '';
      let parsedAny = false;
      const take = (line: string) => {
        if (!line.trim()) return;
        let chunk: OllamaChatResponse;
        try {
          chunk = JSON.parse(line) as OllamaChatResponse;
        } catch {
          return;
        }
        parsedAny = true;
        if (chunk.error) throw new ProviderError(`Ollama error: ${chunk.error}`, this.id, 'provider_error');
        text += chunk.message?.content ?? '';
        if (chunk.done) {
          recordStats(chunk);
          meterTokens(chunk.prompt_eval_count ?? 0, chunk.eval_count ?? 0, (chunk.eval_duration ?? 0) / 1e6);
        }
      };
      try {
        const decoder = new TextDecoder();
        const reader = res.body?.getReader();
        while (reader) {
          const { value, done } = await reader.read();
          if (done) break;
          const piece = decoder.decode(value, { stream: true });
          raw += piece;
          pending += piece;
          const lines = pending.split('\n');
          pending = lines.pop() ?? '';
          for (const line of lines) take(line);
          if (text) phase = 'stall';
          arm(phase === 'start' ? env.OLLAMA_TIMEOUT_MS : stallMs);
        }
        take(pending);
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        if ((err as Error).name === 'AbortError' || controller.signal.aborted) throw timeoutError();
        throw new ProviderError(`The connection to Ollama broke mid-reply: ${(err as Error).message}`, this.id, 'unreachable');
      }
      // A server that ignored `stream` and sent one pretty-printed object.
      if (!parsedAny && raw.trim()) {
        try {
          const json = JSON.parse(raw) as OllamaChatResponse;
          if (json.error) throw new ProviderError(`Ollama error: ${json.error}`, this.id, 'provider_error');
          text = json.message?.content ?? '';
        } catch (err) {
          if (err instanceof ProviderError) throw err;
        }
      }

      if (!text.trim()) {
        throw new ProviderError('Empty completion from Ollama', this.id, 'empty_response');
      }
      return text;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async completeJson(req: JsonCompletionRequest): Promise<string> {
    const images = req.images?.length && (await this.supportsVision()) ? req.images : [];
    // The shared context (the video's brief) goes first: it is the same in
    // every call of a run, and Ollama reuses the work of reading a prompt's
    // unchanged beginning — the brief is read once, not once per call.
    const system = req.context ? `${req.context}\n\n${req.system}` : req.system;
    return this.chat(system, req.user, req.schema ?? 'json', req.temperature ?? 0.3, req.maxTokens, images);
  }

  async analyzeSegments(req: AnalyzeRequest): Promise<AnalysisSegmentOutput[]> {
    const raw = await this.chat(
      ANALYZE_SYSTEM_PROMPT(LLM_JUDGED_FACTORS, req.judgeOnly),
      buildAnalyzeUserPrompt(req),
      ANALYZE_SCHEMA(req.judgeOnly),
      // Judging clips wants consistency, not flair.
      0.2,
      // Eighteen verdicts; with titles and tags, the same budget the hosted providers get.
      req.judgeOnly ? 2500 : 4000,
    );
    return parseAnalyzeResponse(raw, req, this.id);
  }

  async generateMetadata(req: MetadataRequest): Promise<MetadataResponse> {
    const raw = await this.chat(
      METADATA_SYSTEM_PROMPT,
      buildMetadataUserPrompt(req),
      METADATA_SCHEMA,
      // Titles and hooks are the one place a little variation earns its keep,
      // and `variation` exists so the user can ask for another take.
      0.7,
      800,
    );
    return parseMetadataResponse(raw, this.id);
  }
}

/**
 * Where the model runs and how fast it went: the one thing that explains a
 * slow local run. Ollama's /api/ps says how much of the loaded model sits in
 * video memory; anything less than all of it means layers run on the CPU,
 * which is several times slower. Null when Ollama or the model is not loaded.
 */
export async function ollamaHealth(): Promise<{ text: string; slow: boolean; advice: string | null } | null> {
  await refreshEngine();
  const target = ollamaTarget();
  const modelName = target.model;
  let gpuShare: number | null = null;
  try {
    const res = await fetch(`${target.baseUrl.replace(/\/$/, '')}/api/ps`, { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const json = (await res.json()) as { models?: Array<{ name?: string; model?: string; size?: number; size_vram?: number }> };
      const want = modelName.includes(':') ? modelName : `${modelName}:latest`;
      const m = (json.models ?? []).find((x) => x.name === want || x.model === want || x.name === modelName);
      if (m?.size) gpuShare = Math.max(0, Math.min(1, (m.size_vram ?? 0) / m.size));
    }
  } catch {
    // Speed alone still says something.
  }
  const speed = lastSpeed;
  if (gpuShare === null && !speed) return null;

  const where =
    gpuShare === null ? null : gpuShare >= 0.99 ? 'all on the GPU' : gpuShare <= 0.01 ? 'on the CPU only' : `${Math.round(gpuShare * 100)}% on the GPU, the rest on the CPU`;
  const rates = speed?.writePerSec
    ? `writes ${speed.writePerSec} tokens/s${speed.readPerSec ? `, reads ${Math.round(speed.readPerSec)} tokens/s` : ''}`
    : null;
  const text = `Local model ${modelName}: ${[where, rates].filter(Boolean).join('; ')}.`;
  const slow = (gpuShare !== null && gpuShare < 0.95) || (speed?.writePerSec != null && speed.writePerSec < 10);
  const advice = !slow
    ? null
    : gpuShare !== null && gpuShare < 0.95
      ? `${modelName} does not fit in video memory, so part of it runs on the CPU and every AI step is several times slower. ` +
        'Try a smaller model (e.g. qwen2.5vl:3b or gemma3:4b), lower OLLAMA_MAX_CTX to 8192, or close other programs using the GPU.'
      : `${modelName} writes under 10 tokens/s on this machine, so AI steps take minutes each. ` +
        'A smaller model (e.g. qwen2.5vl:3b or gemma3:4b) is much faster; check that Ollama sees your GPU.';
  return { text, slow, advice };
}

/**
 * Ask Ollama to let go of the model now (keep_alive 0), freeing its video
 * memory. Used before a local whisper.cpp run: on an 8 GB card a 7B model
 * kept warm leaves a CUDA/Vulkan whisper no room. Reloading afterwards costs
 * seconds. Best-effort; never throws.
 */
export async function unloadOllamaModel(baseUrl = env.OLLAMA_BASE_URL): Promise<boolean> {
  if (!env.OLLAMA_MODEL || !env.OLLAMA_UNLOAD_FOR_WHISPER) return false;
  // The finalists' model too, when one is set: both may be warm.
  const models = [...new Set([mainModel(), env.OLLAMA_MODEL, env.OLLAMA_FINAL_MODEL].filter(Boolean))];
  const results = await Promise.all(
    models.map(async (model) => {
      try {
        const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/generate`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model, keep_alive: 0 }),
          signal: AbortSignal.timeout(10_000),
        });
        await res.text().catch(() => '');
        return res.ok;
      } catch {
        return false;
      }
    }),
  );
  return results[0] ?? false;
}

/** Models Ollama reports as installed. Used by setup and doctor, not the pipeline. */
export async function listOllamaModels(baseUrl = env.OLLAMA_BASE_URL, timeoutMs = 3000): Promise<string[] | null> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/tags`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { models?: Array<{ name?: string }> };
    return (json.models ?? []).map((m) => m.name ?? '').filter(Boolean);
  } catch {
    return null;
  }
}
