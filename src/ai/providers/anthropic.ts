/**
 * Anthropic provider, on the official SDK.
 *
 * Current Claude models changed three things the old raw-HTTP adapter relied
 * on: an assistant prefill (`{`) and a `temperature` are both rejected with a
 * 400, and thinking is on by default, spending output tokens before the
 * answer. So the reply's shape is now enforced by structured outputs (the
 * same schemas Ollama decodes against, in their strict form), sampling
 * parameters go only to the older models that take them, `effort` is kept
 * low — scoring clips is judgement, not a proof — and `max_tokens` leaves
 * room for the thinking that precedes the JSON.
 */
import Anthropic from '@anthropic-ai/sdk';
import { env } from '@/lib/env';
import { apiKey, apiModel } from '@/ai/keys';
import { ProviderError, type AIProvider, type AnalysisSegmentOutput, type AnalyzeRequest, type JsonCompletionRequest, type MetadataRequest, type MetadataResponse, type RequestImage } from './types';
import { ANALYZE_SYSTEM_PROMPT, LLM_JUDGED_FACTORS, METADATA_SYSTEM_PROMPT, buildAnalyzeUserPrompt, buildMetadataUserPrompt, parseAnalyzeResponse, parseMetadataResponse } from './prompts';
import { ANALYZE_SCHEMA, METADATA_SCHEMA, toStrictSchema } from './schema';

/** Claude 5.x and the late 4.x line: thinking by default, no prefill, no sampling knobs, `effort`. */
const CURRENT = /claude-(?:opus|sonnet|haiku|fable|mythos)-(?:5|4-[6-9])(?!\d)/;
/** Models that accept `output_config.format` (structured outputs). */
const STRUCTURED = /claude-(?:opus|sonnet|haiku|fable|mythos)-(?:5|4-[1-9])(?!\d)/;
/**
 * Models with server-side fallbacks on the Claude API: when one is
 * overloaded, Anthropic serves the request from its fallback chain instead
 * of answering 529, so a busy hour does not drop a run to the heuristics.
 */
const SERVER_FALLBACK = /claude-(?:fable-5-1|opus-5-5|opus-5|sonnet-5-5)(?![-\d])/;
/** Headroom for the thinking a current model does before it answers. */
const THINKING_HEADROOM = 8000;

export interface AnthropicOptions {
  /** For tests: the transport the SDK sends through. */
  fetch?: typeof fetch;
}

export function modelTraits(model: string, baseUrl: string) {
  const current = CURRENT.test(model);
  return {
    current,
    structured: STRUCTURED.test(model),
    serverFallback: SERVER_FALLBACK.test(model) && /^https:\/\/api\.anthropic\.com\/?$/.test(baseUrl),
  };
}

/** The JSON in a reply, without the fences or preamble an unconstrained model may add. */
export function jsonFromText(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1] : text).trim();
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  return start >= 0 && end > start ? body.slice(start, end + 1) : body;
}

interface ChatRequest {
  system: string;
  context?: string;
  user: string;
  maxTokens: number;
  temperature?: number;
  schema?: unknown;
  images?: RequestImage[];
}

export class AnthropicProvider implements AIProvider {
  readonly id = 'anthropic';
  readonly label = 'Anthropic';
  private client: { key: string; baseURL: string; sdk: Anthropic } | null = null;

  constructor(private readonly options: AnthropicOptions = {}) {}

  isConfigured(): boolean {
    return Boolean(apiKey('anthropic'));
  }

  /** Claude 5.x and the late 4.x line read 1M tokens; older models 200k. */
  contextTokens(): number {
    return CURRENT.test(apiModel('anthropic')) ? 1_000_000 : 200_000;
  }

  /** Every Claude model this app would be pointed at reads images. */
  async supportsVision(): Promise<boolean> {
    return this.isConfigured();
  }

  private sdk(): Anthropic {
    const key = apiKey('anthropic');
    const baseURL = env.ANTHROPIC_BASE_URL.replace(/\/$/, '');
    if (!this.client || this.client.key !== key || this.client.baseURL !== baseURL) {
      this.client = {
        key,
        baseURL,
        sdk: new Anthropic({ apiKey: key, baseURL, maxRetries: 2, timeout: 180_000, ...(this.options.fetch ? { fetch: this.options.fetch } : {}) }),
      };
    }
    return this.client.sdk;
  }

  private async chat(req: ChatRequest): Promise<string> {
    if (!this.isConfigured()) {
      throw new ProviderError('No Anthropic API key: add one in Settings > AI server or set ANTHROPIC_API_KEY', this.id, 'not_configured', false);
    }
    const model = apiModel('anthropic');
    const traits = modelTraits(model, env.ANTHROPIC_BASE_URL);

    const content: Anthropic.Beta.BetaContentBlockParam[] = [
      ...(req.images ?? []).map((image) => ({
        type: 'image' as const,
        source: { type: 'base64' as const, media_type: image.mediaType, data: image.data.toString('base64') },
      })),
      { type: 'text' as const, text: req.user },
    ];

    const outputConfig: Anthropic.Beta.BetaOutputConfig = {};
    if (traits.current) outputConfig.effort = 'low';
    if (traits.structured && req.schema) {
      outputConfig.format = { type: 'json_schema', schema: toStrictSchema(req.schema) as Record<string, unknown> };
    }

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await this.sdk().beta.messages.create({
        model,
        max_tokens: req.maxTokens + (traits.current ? THINKING_HEADROOM : 0),
        system: systemBlocks(
          traits.structured && req.schema ? req.system : `${req.system}\n\nReply with a single JSON object and nothing else.`,
          req.context,
        ),
        messages: [{ role: 'user', content }],
        ...(traits.current || req.temperature === undefined ? {} : { temperature: req.temperature }),
        ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
        ...(traits.serverFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      });
    } catch (err) {
      throw toProviderError(err, this.id);
    }

    if (message.stop_reason === 'refusal') {
      throw new ProviderError('Claude declined to answer this request', this.id, 'refusal', false);
    }
    const text = message.content
      .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('');
    if (!text.trim()) {
      throw new ProviderError(
        message.stop_reason === 'max_tokens' ? 'Claude ran out of tokens before answering' : 'Empty completion from Anthropic',
        this.id,
        'empty_response',
      );
    }
    return jsonFromText(text);
  }

  async completeJson(req: JsonCompletionRequest): Promise<string> {
    return this.chat(req);
  }

  async analyzeSegments(req: AnalyzeRequest): Promise<AnalysisSegmentOutput[]> {
    const raw = await this.chat({
      system: ANALYZE_SYSTEM_PROMPT(LLM_JUDGED_FACTORS, req.judgeOnly),
      user: buildAnalyzeUserPrompt(req),
      maxTokens: req.judgeOnly ? 2500 : 4000,
      temperature: 0.2,
      schema: ANALYZE_SCHEMA(req.judgeOnly),
    });
    return parseAnalyzeResponse(raw, req, this.id);
  }

  async generateMetadata(req: MetadataRequest): Promise<MetadataResponse> {
    const raw = await this.chat({
      system: METADATA_SYSTEM_PROMPT,
      user: buildMetadataUserPrompt(req),
      maxTokens: 800,
      temperature: 0.7,
      schema: METADATA_SCHEMA,
    });
    return parseMetadataResponse(raw, this.id);
  }
}

/**
 * The instructions, then the shared context, with a cache breakpoint after
 * them: a run of requests that differ only in the excerpt they carry reads
 * the long common part from the cache. (Below the model's minimum cacheable
 * length the breakpoint is simply ignored.)
 */
export function systemBlocks(system: string, context?: string): Anthropic.Beta.BetaTextBlockParam[] {
  const blocks: Anthropic.Beta.BetaTextBlockParam[] = [{ type: 'text', text: system }];
  if (context?.trim()) blocks.push({ type: 'text', text: context });
  blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: 'ephemeral' } };
  return blocks;
}

function toProviderError(err: unknown, providerId: string): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof Anthropic.APIError && typeof err.status === 'number') {
    const status = err.status;
    // The SDK has already retried what is worth retrying; what reaches here is
    // either terminal (bad key, bad request) or a service still unavailable.
    const retryable = status === 408 || status === 429 || status >= 500;
    return new ProviderError(`anthropic returned ${status}: ${err.message.slice(0, 300)}`, providerId, `http_${status}`, retryable);
  }
  const message = err instanceof Error ? err.message : String(err);
  return new ProviderError(`anthropic request failed: ${message}`, providerId, 'network_error', true);
}
