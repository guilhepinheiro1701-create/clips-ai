/**
 * HighlightService — the analysis half of the pipeline.
 *
 * Candidates → scores → LLM refinement (when available) → selection.
 * Each stage is independently testable and the LLM stage is strictly optional:
 * its absence changes quality, never behaviour.
 */
import 'server-only';
import { resolveAIProvider } from '@/ai/registry';
import { ProviderError, type AnalysisSegmentOutput } from '@/ai/providers/types';
import { buildCandidates, findSpeechPauses, snapBoundaries } from '@/ai/segmentation';
import { scoreCandidate } from '@/ai/scoring';
import { SELECTION_PRESETS, autoClipCount, selectClips } from '@/ai/selection';
import { buildDocumentFrequency, generateMetadata, generateReason } from '@/ai/metadata';
import type {
  ClipCandidate,
  ProcessingOptions,
  Scene,
  ScoreFactor,
  TranscriptSegmentData,
} from '@/types';
import { round } from '@/lib/utils';

export interface AnalyzeInput {
  segments: TranscriptSegmentData[];
  scenes: Scene[];
  videoDurationSec: number;
  options: ProcessingOptions;
  transcriptionConfidence: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Reported when the LLM pass is skipped or fails. */
  onDegraded?: (reason: string) => void;
}

export interface AnalyzeResult {
  candidates: ClipCandidate[];
  selected: ClipCandidate[];
  rejected: Array<{ candidate: ClipCandidate; reason: string }>;
  provider: string;
  llmRefined: boolean;
}

/** How many top candidates get sent to the LLM. Bounded to control cost. */
const LLM_REFINE_LIMIT = 18;

export class HighlightService {
  async analyze(input: AnalyzeInput): Promise<AnalyzeResult> {
    const { segments, scenes, videoDurationSec, options, transcriptionConfidence } = input;

    if (!segments.length) {
      return { candidates: [], selected: [], rejected: [], provider: 'none', llmRefined: false };
    }

    // --- 1. Candidate windows -------------------------------------------
    const windows = buildCandidates(segments, {
      minDurationSec: options.minDurationSec,
      maxDurationSec: options.maxDurationSec,
      videoDurationSec,
      scenes,
    });

    if (!windows.length) {
      return { candidates: [], selected: [], rejected: [], provider: 'none', llmRefined: false };
    }

    const pauses = findSpeechPauses(segments);
    const snapped = windows.map((w) =>
      snapBoundaries(w, pauses, scenes, {
        minDurationSec: options.minDurationSec,
        maxDurationSec: options.maxDurationSec,
        videoDurationSec,
      }),
    );

    input.onProgress?.(0.25);

    // --- 2. Heuristic scoring -------------------------------------------
    const segmentByIndex = new Map(segments.map((s) => [s.index, s]));
    const df = buildDocumentFrequency(snapped.map((w) => w.text));

    let candidates: ClipCandidate[] = snapped.map((w) => {
      const windowSegments = w.segmentIndices
        .map((i) => segmentByIndex.get(i))
        .filter((s): s is TranscriptSegmentData => Boolean(s));

      const score = scoreCandidate(
        {
          text: w.text,
          segments: windowSegments,
          start: w.start,
          end: w.end,
          videoDurationSec,
          transcriptionConfidence,
          sceneAlignmentSec: Number.isFinite(w.sceneAlignmentSec) ? w.sceneAlignmentSec : undefined,
          speakerCount: w.speakerCount,
        },
        options.weights,
      );

      const meta = generateMetadata(w.text, options.focus, df, snapped.length);

      return {
        start: w.start,
        end: w.end,
        title: meta.title,
        description: meta.description,
        hook: meta.hook,
        reason: generateReason({ score, start: w.start, end: w.end }),
        transcript: w.text,
        hashtags: meta.hashtags,
        keywords: meta.keywords,
        score,
        segmentIndices: w.segmentIndices,
        thumbnailTime: round(w.start + Math.min(2.5, (w.end - w.start) * 0.2), 3),
      };
    });

    input.onProgress?.(0.55);

    // --- 3. Optional LLM refinement --------------------------------------
    const { provider } = resolveAIProvider();
    let llmRefined = false;

    if (provider.id !== 'heuristic') {
      const top = [...candidates].sort((a, b) => b.score.total - a.score.total).slice(0, LLM_REFINE_LIMIT);

      try {
        const outputs = await provider.analyzeSegments({
          segments: top.map((c, i) => ({
            id: `c${i}`,
            start: c.start,
            end: c.end,
            text: c.transcript,
          })),
          language: options.language,
          focus: options.focus,
          videoSummary: segments
            .slice(0, 8)
            .map((s) => s.text)
            .join(' ')
            .slice(0, 700),
        });

        candidates = applyLlmOutputs(candidates, top, outputs, {
          segmentByIndex,
          videoDurationSec,
          transcriptionConfidence,
          options,
        });
        llmRefined = true;
      } catch (err) {
        const message =
          err instanceof ProviderError
            ? `${provider.label} analysis failed (${err.code}) — using the built-in scoring engine. ${err.message}`
            : `${provider.label} analysis failed — using the built-in scoring engine. ${(err as Error).message}`;
        input.onDegraded?.(message);
      }
    } else {
      input.onDegraded?.('No LLM configured — clips were scored by the built-in heuristic engine.');
    }

    input.onProgress?.(0.85);

    // --- 4. Selection -----------------------------------------------------
    const limit =
      options.clipCount === 'auto' ? autoClipCount(videoDurationSec) : Number(options.clipCount) || 5;
    const preset = SELECTION_PRESETS[options.intensity] ?? SELECTION_PRESETS.balanced;

    const { selected, rejected } = selectClips(candidates, { limit, ...preset });

    input.onProgress?.(1);

    return { candidates, selected, rejected, provider: provider.id, llmRefined };
  }
}

/** Merge LLM outputs back onto the candidate list, re-scoring the ones it saw. */
function applyLlmOutputs(
  all: ClipCandidate[],
  top: ClipCandidate[],
  outputs: AnalysisSegmentOutput[],
  context: {
    segmentByIndex: Map<number, TranscriptSegmentData>;
    videoDurationSec: number;
    transcriptionConfidence: number;
    options: ProcessingOptions;
  },
): ClipCandidate[] {
  const byId = new Map(outputs.map((o) => [o.id, o]));
  const refined = new Map<ClipCandidate, ClipCandidate>();

  top.forEach((candidate, i) => {
    const output = byId.get(`c${i}`);
    if (!output) return;

    const windowSegments = candidate.segmentIndices
      .map((idx) => context.segmentByIndex.get(idx))
      .filter((s): s is TranscriptSegmentData => Boolean(s));

    const score = scoreCandidate(
      {
        text: candidate.transcript,
        segments: windowSegments,
        start: candidate.start,
        end: candidate.end,
        videoDurationSec: context.videoDurationSec,
        transcriptionConfidence: context.transcriptionConfidence,
        speakerCount: new Set(windowSegments.map((s) => s.speaker)).size || 1,
        llmHints: output.factors as Partial<Record<ScoreFactor, number>> | undefined,
      },
      context.options.weights,
    );

    refined.set(candidate, {
      ...candidate,
      score,
      title: output.title ?? candidate.title,
      description: output.description ?? candidate.description,
      hook: output.hook ?? candidate.hook,
      hashtags: output.hashtags ?? candidate.hashtags,
      keywords: output.keywords ?? candidate.keywords,
      reason: output.reason ?? generateReason({ score, start: candidate.start, end: candidate.end }),
    });
  });

  return all.map((c) => refined.get(c) ?? c);
}

export const highlightService = new HighlightService();
