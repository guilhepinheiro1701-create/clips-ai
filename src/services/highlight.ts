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
import {
  buildActionCandidates,
  findActionPeaks,
  mergeCandidates,
  windowActionStrength,
} from '@/ai/action';
import type { EnergyEnvelope } from '@/video/audio-energy';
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
import { biasDuration, biasWeights, detectNiche, nicheProfile, resolveActionBalance, type Niche, type NicheDetection } from '@/ai/niche';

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
  /**
   * Loudness over the whole video, when the audio could be sampled.
   *
   * Without it the analysis is transcript-only, exactly as it was before — so
   * a run on a machine where sampling failed degrades in quality, not in
   * behaviour.
   */
  energy?: EnergyEnvelope;
}

export interface AnalyzeResult {
  candidates: ClipCandidate[];
  selected: ClipCandidate[];
  rejected: Array<{ candidate: ClipCandidate; reason: string }>;
  provider: string;
  llmRefined: boolean;
  /** What the video was taken to be, and what that changed. */
  niche: NicheDetection & { applied: boolean; label: string | null; rationale: string | null };
  /** How many of the scored candidates came from loudness rather than speech. */
  actionCandidates: number;
  /** The speech-vs-action balance actually used. */
  actionBalance: number;
}

/** mm:ss, for naming clips that have no words to be named after. */
function formatClock(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** How many top candidates get sent to the LLM. Bounded to control cost. */
const LLM_REFINE_LIMIT = 18;

/** ContentFocus values that name a niche outright. The rest fall back to detection. */
const FOCUS_AS_NICHE: Partial<Record<ProcessingOptions['focus'], Niche>> = {
  education: 'education',
  gameplay: 'gameplay',
  interview: 'interview',
  podcast: 'podcast',
  motivation: 'motivation',
  product: 'product',
  vlog: 'vlog',
};

/**
 * Decide what kind of video this is, and fold that into the options.
 *
 * An explicit focus is an instruction and is used as-is; only "auto" detects.
 * Either way the profile is applied the same, so choosing "Podcast" by hand
 * and having it detected give the same clips.
 */
function resolveNiche(
  input: AnalyzeInput,
  segments: TranscriptSegmentData[],
  scenes: Scene[],
  videoDurationSec: number,
): { options: ProcessingOptions; niche: AnalyzeResult['niche'] } {
  const { options } = input;

  const transcript = segments.map((s) => s.text).join(' ');
  const speakers = new Set(segments.map((s) => s.speaker).filter(Boolean));
  const spokenSec = segments.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0);
  const minutes = Math.max(videoDurationSec / 60, 1 / 60);

  const chosen = FOCUS_AS_NICHE[options.focus];
  const detection: NicheDetection = chosen
    ? { niche: chosen, confidence: 1, scores: {} as never, reasons: ['you chose this focus'] }
    : detectNiche({
        transcript,
        durationSec: videoDurationSec,
        speakerCount: speakers.size,
        sceneChangesPerMin: scenes.length / minutes,
        speechRatio: videoDurationSec > 0 ? Math.min(1, spokenSec / videoDurationSec) : 0,
        wordsPerMinute: transcript.split(/\s+/).filter(Boolean).length / minutes,
      });

  if (detection.niche === 'unknown') {
    return {
      options,
      niche: { ...detection, applied: false, label: null, rationale: null },
    };
  }

  const profile = nicheProfile(detection.niche);
  const duration = biasDuration(detection.niche, {
    min: options.minDurationSec,
    max: options.maxDurationSec,
  });

  return {
    options: {
      ...options,
      weights: biasWeights(options.weights, detection.niche),
      minDurationSec: duration.min,
      maxDurationSec: duration.max,
    },
    niche: { ...detection, applied: true, label: profile.label, rationale: profile.rationale },
  };
}

export class HighlightService {
  async analyze(input: AnalyzeInput): Promise<AnalyzeResult> {
    const { segments, scenes, videoDurationSec, transcriptionConfidence } = input;

    // A recording with no speech at all used to stop here, which is why a
    // silent gameplay capture produced nothing. With an energy envelope there
    // is still something to find.
    if (!segments.length && !input.energy?.values.length) {
      return {
        candidates: [], selected: [], rejected: [], provider: 'none', llmRefined: false,
        actionCandidates: 0, actionBalance: 0,
        niche: { niche: 'unknown', confidence: 0, scores: {} as never, reasons: [], applied: false, label: null, rationale: null },
      };
    }

    // --- 0. What kind of video is this? ----------------------------------
    // A podcast and a gameplay recording want opposite treatment, and until
    // this the pipeline treated them identically. The detection runs off what
    // has already been extracted, so it costs nothing extra.
    const { options, niche } = resolveNiche(input, segments, scenes, videoDurationSec);

    // --- 1. Candidate windows -------------------------------------------
    const speechWindows = buildCandidates(segments, {
      minDurationSec: options.minDurationSec,
      maxDurationSec: options.maxDurationSec,
      videoDurationSec,
      scenes,
    });

    const pauses = findSpeechPauses(segments);
    const snapSpeech = speechWindows.map((w) =>
      snapBoundaries(w, pauses, scenes, {
        minDurationSec: options.minDurationSec,
        maxDurationSec: options.maxDurationSec,
        videoDurationSec,
      }),
    );

    // --- 1b. Candidates from the audio ----------------------------------
    // Where the transcript is thin, loudness is the only thing left that says
    // where something happened. These windows are built around a peak rather
    // than a sentence, so they are *not* snapped to speech pauses — the pause
    // nearest a gunshot is not where the clip should begin.
    const actionBalance = resolveActionBalance(options.speechActionBalance, niche.applied ? niche.niche : 'unknown');
    const actionWindows =
      actionBalance > 0 && input.energy?.values.length
        ? buildActionCandidates(findActionPeaks(input.energy), segments, {
            minDurationSec: options.minDurationSec,
            maxDurationSec: options.maxDurationSec,
            videoDurationSec,
            scenes,
          })
        : [];

    const snapped = mergeCandidates(snapSpeech, actionWindows, { balance: actionBalance });

    if (!snapped.length) {
      return {
        candidates: [], selected: [], rejected: [], provider: 'none', llmRefined: false, niche,
        actionCandidates: 0, actionBalance,
      };
    }

    input.onProgress?.(0.25);

    // --- 2. Heuristic scoring -------------------------------------------
    const segmentByIndex = new Map(segments.map((s) => [s.index, s]));
    const peakStrength = new Map<string, number>();
    for (const w of snapped) {
      if (w.actionStrength !== undefined) peakStrength.set(`${w.start}:${w.end}`, w.actionStrength);
    }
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
          actionStrength: windowActionStrength(input.energy, w.start, w.end),
          peakStrength: w.actionStrength,
        },
        options.weights,
      );

      const meta = generateMetadata(w.text, options.focus, df, snapped.length);
      // A window built from a loudness peak may contain no speech at all, and
      // the text-derived title comes back empty. Name it for what it is and
      // where it is rather than inventing words nobody said.
      if (!meta.title.trim()) {
        meta.title = `Action moment at ${formatClock(w.start)}`;
        meta.hook = meta.hook?.trim() || 'A spike in the action.';
      }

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
          energy: input.energy,
          peakStrength,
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

    return {
      candidates,
      selected,
      rejected,
      provider: provider.id,
      llmRefined,
      niche,
      actionCandidates: snapped.filter((w) => w.source === 'action').length,
      actionBalance,
    };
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
    energy?: EnergyEnvelope;
    /** Peak strength per candidate, keyed by start:end. */
    peakStrength: Map<string, number>;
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
        actionStrength: windowActionStrength(context.energy, candidate.start, candidate.end),
        peakStrength: context.peakStrength.get(`${candidate.start}:${candidate.end}`),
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
