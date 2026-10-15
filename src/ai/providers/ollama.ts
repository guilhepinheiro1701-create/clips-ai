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
  stickyContext = Math.max(stickyContext, contextFor(system, user, maxTokens, env.OLLAMA_NUM_CTX));
  return stickyContext;
}

/** Tests only. */
export function resetStickyContext() {
  stickyContext = 0;
}

export class OllamaProvider implements AIProvider {
  readonly id = 'ollama';
  readonly label = 'Local model (Ollama)';

  /**
   * Configured means a model was named. Reachability is deliberately not part
   * of this: it cannot be checked synchronously, and treating a stopped Ollama
   * as "unconfigured" would silently downgrade a machine the user set up on
   * purpose. A failed call surfaces as a provider error instead, and the
   * pipeline falls back to its heuristics for that run.
   */
  isConfigured(): boolean {
    return Boolean(env.OLLAMA_MODEL);
  }

  private vision: { model: string; can: Promise<boolean> } | null = null;

  /** What `contextFor` will ask Ollama for at most. */
  contextTokens(): number {
    return 32_768;
  }

  /**
   * Whether the configured model takes images. Ollama reports this per model
   * as a "vision" capability (`/api/show`); the answer is cached for the
   * model name, and anything other than a clear yes — an old Ollama without
   * capabilities, a stopped server — counts as no, so a request never fails
   * for having frames attached.
   */
  supportsVision(): Promise<boolean> {
    const model = env.OLLAMA_MODEL;
    if (!model) return Promise.resolve(false);
    if (this.vision?.model !== model) {
      const can = fetch(`${env.OLLAMA_BASE_URL.replace(/\/$/, '')}/api/show`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model }),
        signal: AbortSignal.timeout(5000),
      })
        .then(async (res) => (res.ok ? ((await res.json()) as { capabilities?: string[] }) : {}))
        .then((json: { capabilities?: string[] }) => Boolean(json.capabilities?.includes('vision')))
        .catch(() => false);
      this.vision = { model, can };
    }
    return this.vision.can;
  }

  private async chat(system: string, user: string, schema: unknown, temperature: number, maxTokens = 2048, images: RequestImage[] = []): Promise<string> {
    if (!this.isConfigured()) {
      throw new ProviderError(
        'OLLAMA_MODEL is not set — run `npm run setup:ai` to configure a local model',
        this.id,
        'not_configured',
        false,
      );
    }

    const url = `${env.OLLAMA_BASE_URL.replace(/\/$/, '')}/api/chat`;
    // No shared retry helper here: a local generation can run for minutes, and
    // retrying it three times on a slow machine wastes far more time than it
    // ever recovers. One attempt, one clear error.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.OLLAMA_TIMEOUT_MS);

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: env.OLLAMA_MODEL,
          stream: false,
          format: schema,
          messages: [
            { role: 'system', content: system },
            images.length > 0
              ? { role: 'user', content: user, images: images.map((i) => i.data.toString('base64')) }
              : { role: 'user', content: user },
          ],
          keep_alive: env.OLLAMA_KEEP_ALIVE || undefined,
          options: { temperature, num_ctx: stickyContextFor(system, user, maxTokens), num_predict: maxTokens },
        }),
      });
    } catch (err) {
      const aborted = (err as Error).name === 'AbortError';
      throw new ProviderError(
        aborted
          ? `Ollama did not answer within ${Math.round(env.OLLAMA_TIMEOUT_MS / 1000)}s`
          : `Could not reach Ollama at ${env.OLLAMA_BASE_URL} — is it running?`,
        this.id,
        aborted ? 'timeout' : 'unreachable',
      );
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      // A missing model is the single most common failure and is not worth
      // retrying, so it gets its own message and is marked terminal.
      const missingModel = res.status === 404 || /not found|no such model/i.test(body);
      throw new ProviderError(
        missingModel
          ? `Ollama has no model named "${env.OLLAMA_MODEL}" — pull it with: ollama pull ${env.OLLAMA_MODEL}`
          : `Ollama returned ${res.status}: ${body.slice(0, 200)}`,
        this.id,
        missingModel ? 'model_missing' : 'http_error',
        !missingModel,
      );
    }

    const json = (await res.json()) as OllamaChatResponse;
    if (json.error) throw new ProviderError(`Ollama error: ${json.error}`, this.id, 'provider_error');

    const text = json.message?.content;
    if (!text?.trim()) {
      throw new ProviderError('Empty completion from Ollama', this.id, 'empty_response');
    }
    return text;
  }

  async completeJson(req: JsonCompletionRequest): Promise<string> {
    const images = req.images?.length && (await this.supportsVision()) ? req.images : [];
    const system = req.context ? `${req.system}\n\n${req.context}` : req.system;
    return this.chat(system, req.user, req.schema ?? 'json', req.temperature ?? 0.3, req.maxTokens, images);
  }

  async analyzeSegments(req: AnalyzeRequest): Promise<AnalysisSegmentOutput[]> {
    const raw = await this.chat(
      ANALYZE_SYSTEM_PROMPT(LLM_JUDGED_FACTORS),
      buildAnalyzeUserPrompt(req),
      ANALYZE_SCHEMA(),
      // Judging clips wants consistency, not flair.
      0.2,
      // Eighteen verdicts with titles and tags: the same budget the hosted providers get.
      4000,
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
