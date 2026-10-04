/**
 * OpenAI-compatible provider (works with any /v1-compatible endpoint).
 */
import { env } from '@/lib/env';
import { SCORE_FACTORS } from '@/types';
import { ProviderError, type AIProvider, type AnalysisSegmentOutput, type AnalyzeRequest, type JsonCompletionRequest, type MetadataRequest, type MetadataResponse } from './types';
import { fetchJsonWithRetry } from './http';
import { ANALYZE_SYSTEM_PROMPT, LLM_JUDGED_FACTORS, METADATA_SYSTEM_PROMPT, buildAnalyzeUserPrompt, buildMetadataUserPrompt, parseAnalyzeResponse, parseMetadataResponse } from './prompts';

export class OpenAIProvider implements AIProvider {
  readonly id = 'openai';
  readonly label = 'OpenAI';

  isConfigured(): boolean {
    return Boolean(env.OPENAI_API_KEY);
  }

  private async chat(system: string, user: string, maxTokens: number, temperature = 0.4): Promise<string> {
    if (!this.isConfigured()) {
      throw new ProviderError('OPENAI_API_KEY is not set', this.id, 'not_configured', false);
    }
    const body = {
      model: env.OPENAI_TEXT_MODEL,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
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
          authorization: `Bearer ${env.OPENAI_API_KEY}`,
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
    return this.chat(req.system, req.user, req.maxTokens, req.temperature);
  }

  async analyzeSegments(req: AnalyzeRequest): Promise<AnalysisSegmentOutput[]> {
    const raw = await this.chat(
      ANALYZE_SYSTEM_PROMPT(LLM_JUDGED_FACTORS),
      buildAnalyzeUserPrompt(req),
      4000,
    );
    return parseAnalyzeResponse(raw, req, this.id);
  }

  async generateMetadata(req: MetadataRequest): Promise<MetadataResponse> {
    const raw = await this.chat(METADATA_SYSTEM_PROMPT, buildMetadataUserPrompt(req), 800);
    return parseMetadataResponse(raw, this.id);
  }
}
