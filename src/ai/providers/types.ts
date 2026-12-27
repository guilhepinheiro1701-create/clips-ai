/**
 * The AI provider contract.
 *
 * Every model-backed capability the pipeline needs is expressed here. Swapping
 * OpenAI for Anthropic, or for a local model, means writing one more file in
 * this directory — no other part of the app changes.
 */
import type { StrangerMarks } from '../stranger';
import type { ContentFocus, ScoreFactor, TranscriptResult } from '@/types';

export interface AnalysisSegmentInput {
  id: string;
  start: number;
  end: number;
  text: string;
}

export interface AnalysisSegmentOutput {
  id: string;
  /** Per-factor hints in 0-1. Partial is fine; missing factors fall back to heuristics. */
  factors?: Partial<Record<ScoreFactor, number>>;
  title?: string;
  description?: string;
  hook?: string;
  hashtags?: string[];
  keywords?: string[];
  reason?: string;
  /** The two questions of ai/stranger.ts, 0-10. */
  stranger?: StrangerMarks;
  /** The kind of ideal moment (ai/moment-kinds.ts) the model named. */
  kind?: string;
}

export interface AnalyzeRequest {
  segments: AnalysisSegmentInput[];
  language: string;
  focus: ContentFocus;
  /** Whole-video context so the model can judge self-containment. */
  videoSummary?: string;
  /**
   * Judge only — kind, factors and a reason, no titles or tags. About half
   * the output, and output is what a local model is slow at; the clips that
   * are finally picked get their titles afterwards, in one focused call.
   */
  judgeOnly?: boolean;
}

export interface MetadataRequest {
  transcript: string;
  language: string;
  focus: ContentFocus;
  /** Regenerate with a different angle. */
  variation?: number;
  /** What the whole video is about, so titles and tags fit it. */
  videoContext?: string;
}

export interface MetadataResponse {
  title: string;
  description: string;
  hook: string;
  hashtags: string[];
  keywords: string[];
}

export interface TranscribeRequest {
  /** Absolute path to a local audio file (already extracted to 16kHz mono wav). */
  audioPath: string;
  language: string;
  durationSec: number;
  /** Called with 0-1 as chunks complete. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** Names and terms to spell right: whisper's initial prompt. */
  prompt?: string;
}

export interface AIProvider {
  readonly id: string;
  readonly label: string;
  /** False when required credentials are missing — the app then uses the fallback. */
  isConfigured(): boolean;
  /**
   * Roughly how many input tokens the configured model can read in one
   * request. Callers size what they send by it: a 1M-token model reads half
   * an hour of transcript at once, a local 8B model a few minutes.
   */
  contextTokens(): number;
  analyzeSegments(req: AnalyzeRequest): Promise<AnalysisSegmentOutput[]>;
  generateMetadata(req: MetadataRequest): Promise<MetadataResponse>;
  /** A free-form request whose reply is a JSON object, as raw text. */
  completeJson(req: JsonCompletionRequest): Promise<string>;
  /**
   * Whether this provider's configured model can look at images. A request
   * with images sent to one that cannot has them dropped, not rejected.
   */
  supportsVision(): Promise<boolean>;
}

/** A still frame sent along with a request, for models that can see. */
export interface RequestImage {
  data: Buffer;
  mediaType: 'image/jpeg' | 'image/png';
}

export interface JsonCompletionRequest {
  system: string;
  user: string;
  /** Used to constrain decoding where the provider supports it. */
  schema?: unknown;
  maxTokens: number;
  temperature?: number;
  /** Frames to show the model, when it can see. Ignored by text-only models. */
  images?: RequestImage[];
  /**
   * Context shared by a run of requests — the brief of the whole video, what
   * this user tends to keep. Sent with the instructions, and cached by
   * providers that cache prompts, so twenty requests pay for it once.
   */
  context?: string;
}

export interface TranscriptionProvider {
  readonly id: string;
  readonly label: string;
  isConfigured(): boolean;
  transcribe(req: TranscribeRequest): Promise<TranscriptResult>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly provider: string,
    readonly code: string = 'provider_error',
    readonly retryable = true,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
