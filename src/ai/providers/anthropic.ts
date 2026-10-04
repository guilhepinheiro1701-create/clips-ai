/**
 * Anthropic provider.
 */
import { env } from '@/lib/env';
import { SCORE_FACTORS } from '@/types';
import { ProviderError, type AIProvider, type AnalysisSegmentOutput, type AnalyzeRequest, type JsonCompletionRequest, type MetadataRequest, type MetadataResponse } from './types';
import { fetchJsonWithRetry } from './http';
import { ANALYZE_SYSTEM_PROMPT, LLM_JUDGED_FACTORS, METADATA_SYSTEM_PROMPT, buildAnalyzeUserPrompt, buildMetadataUserPrompt, parseAnalyzeResponse, parseMetadataResponse } from './prompts';

export class AnthropicProvider implements AIProvider {
  readonly id = 'anthropic';
  readonly label = 'Anthropic';

  isConfigured(): boolean {
    return Boolean(env.ANTHROPIC_API_KEY);
  }

  private async chat(system: string, user: string, maxTokens: number, temperature = 0.4): Promise<string> {
    if (!this.isConfigured()) {
      throw new ProviderError('ANTHROPIC_API_KEY is not set', this.id, 'not_configured', false);
    }

    const json = await fetchJsonWithRetry<{ content: Array<{ type: string; text?: string }> }>(
      `${env.ANTHROPIC_BASE_URL.replace(/\/$/, '')}/v1/messages`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: env.ANTHROPIC_TEXT_MODEL,
          max_tokens: maxTokens,
          temperature,
          system,
          messages: [
            { role: 'user', content: user },
            // Prefilling the opening brace keeps the reply parseable as JSON.
            { role: 'assistant', content: '{' },
          ],
        }),
      },
      this.id,
    );

    const text = json.content?.find((c) => c.type === 'text')?.text;
    if (!text) throw new ProviderError('Empty completion from Anthropic', this.id, 'empty_response');
    return `{${text}`;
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
