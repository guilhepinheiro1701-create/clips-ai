/**
 * The always-available provider.
 *
 * It needs no credentials and no network, and it powers DEMO MODE. Its output
 * is derived from the real transcript by the same linguistic engine the scorer
 * uses, so a demo run produces genuinely content-specific clips — just without
 * an LLM's judgement layered on top.
 */
import type {
  AIProvider,
  AnalysisSegmentOutput,
  AnalyzeRequest,
  JsonCompletionRequest,
  MetadataRequest,
  MetadataResponse,
} from './types';
import { ProviderError } from './types';
import { buildDocumentFrequency, generateMetadata, generateReason } from '../metadata';
import { scoreCandidate } from '../scoring';

export class HeuristicProvider implements AIProvider {
  readonly id = 'heuristic';
  readonly label = 'Built-in heuristic engine';

  isConfigured(): boolean {
    return true;
  }

  contextTokens(): number {
    return 0;
  }

  async supportsVision(): Promise<boolean> {
    return false;
  }

  /** There is no model to ask; callers check the provider id before using this. */
  async completeJson(_req: JsonCompletionRequest): Promise<string> {
    throw new ProviderError('The heuristic engine cannot answer free-form requests.', this.id, 'not_configured', false);
  }

  async analyzeSegments(req: AnalyzeRequest): Promise<AnalysisSegmentOutput[]> {
    const df = buildDocumentFrequency(req.segments.map((s) => s.text));
    const total = req.segments.length;

    return req.segments.map((s) => {
      const meta = generateMetadata(s.text, req.focus, df, total);
      const score = scoreCandidate({
        text: s.text,
        segments: [],
        start: s.start,
        end: s.end,
        videoDurationSec: s.end,
      });
      return {
        id: s.id,
        title: meta.title,
        description: meta.description,
        hook: meta.hook,
        hashtags: meta.hashtags,
        keywords: meta.keywords,
        reason: generateReason({ score, start: s.start, end: s.end }),
      };
    });
  }

  async generateMetadata(req: MetadataRequest): Promise<MetadataResponse> {
    const meta = generateMetadata(req.transcript, req.focus);
    if (!req.variation) return meta;

    // Deterministic variations so "regenerate" gives a genuinely different
    // angle rather than reshuffling the same words.
    const angles = [
      (t: string) => t,
      (t: string) => `Why ${t.charAt(0).toLowerCase()}${t.slice(1)}`,
      (t: string) => `${t} — here's what that means`,
      (t: string) => `The part nobody mentions: ${t.charAt(0).toLowerCase()}${t.slice(1)}`,
      (t: string) => `${t}?`,
    ];
    const angle = angles[req.variation % angles.length];
    return { ...meta, title: angle(meta.title).slice(0, 90) };
  }
}
