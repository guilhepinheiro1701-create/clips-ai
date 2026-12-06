/**
 * OpenAI-compatible provider (works with any /v1-compatible endpoint).
 */
import { env } from '@/lib/env';
import { apiKey, apiModel } from '@/ai/keys';
import { SCORE_FACTORS } from '@/types';
import { ProviderError, type AIProvider, type AnalysisSegmentOutput, type AnalyzeRequest, type JsonCompletionRequest, type MetadataRequest, type MetadataResponse, type RequestImage } from './types';
import { fetchJsonWithRetry } from './http';
import { ANALYZE_SYSTEM_PROMPT, LLM_JUDGED_FACTORS, METADATA_SYSTEM_PROMPT, buildAnalyzeUserPrompt, buildMetadataUserPrompt, parseAnalyzeResponse, parseMetadataResponse } from './prompts';

export class OpenAIProvider implements AIProvider {
  readonly id = 'openai';
  readonly label = 'OpenAI';

  isConfigured(): boolean {
    return Boolean(apiKey('openai'));
  }

  /** GPT-4o and later read 128k tokens; an unknown compatible model is assumed smaller. */
  contextTokens(): number {
    return /gpt-4o|gpt-4\.1|gpt-5|(^|[^a-z])o[1-9]/i.test(apiModel('openai')) ? 128_000 : 16_000;
  }

  /**
   * OpenAI-compatible endpoints rarely say whether a model sees, so this goes
   * by name: the GPT-4o/4.1/5 and o-series families do, as do models named
   * for vision. Anything else gets text only, which every model accepts.
   */
  async supportsVision(): Promise<boolean> {
    return this.isConfigured() && /gpt-4o|gpt-4\.1|gpt-5|(^|[^a-z])o[1-9]|vision|-vl/i.test(apiModel('openai'));
  }

  private async chat(system: string, user: string, maxTokens: number, temperature = 0.4, images: RequestImage[] = [], context?: string): Promise<string> {
    if (!this.isConfigured()) {
      throw new ProviderError('No OpenAI API key: add one in Settings > AI server or set OPENAI_API_KEY', this.id, 'not_configured', false);
    }
    const body = {
      model: apiModel('openai'),
      messages: [
        // OpenAI caches a repeated prompt prefix by itself; the shared context
        // goes right after the instructions so it is part of that prefix.
        { role: 'system', content: context ? `${system}\n\n${context}` : system },
        images.length > 0
          ? {
              role: 'user',
              content: [
                { type: 'text', text: user },
                ...images.map((i) => ({
                  type: 'image_url',
                  // Low detail is a fixed, small token cost per frame — enough
                  // to tell gameplay from a facecam, a menu, a death screen.
                  image_url: { url: `data:${i.mediaType};base64,${i.data.toString('base64')}`, detail: 'low' },
                })),
              ],
            }
          : { role: 'user', content: user },
      ],
      response_format: { type: 'json_object' as const },
      max_completion_tokens: maxTokens,
      temperature,
    };

    const json = await fetchJsonWithRetry<{ choices: Array<{ message: { content: string } }> }>(
      `${env.OPENAI_BASE_URL.replace(/\/$/, '')}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey('openai')}`,
        },
        body: JSON.stringify(body),
      },
      this.id,
    );

    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new ProviderError('Empty completion from OpenAI', this.id, 'empty_response');
    return content;
  }

  async completeJson(req: JsonCompletionRequest): Promise<string> {
    const images = req.images?.length && (await this.supportsVision()) ? req.images : [];
    return this.chat(req.system, req.user, req.maxTokens, req.temperature, images, req.context);
  }

  async analyzeSegments(req: AnalyzeRequest): Promise<AnalysisSegmentOutput[]> {
    const raw = await this.chat(
      ANALYZE_SYSTEM_PROMPT(LLM_JUDGED_FACTORS, req.judgeOnly),
      buildAnalyzeUserPrompt(req),
      req.judgeOnly ? 2500 : 4000,
    );
    return parseAnalyzeResponse(raw, req, this.id);
  }

  async generateMetadata(req: MetadataRequest): Promise<MetadataResponse> {
    const raw = await this.chat(METADATA_SYSTEM_PROMPT, buildMetadataUserPrompt(req), 800);
    return parseMetadataResponse(raw, this.id);
  }
}
