/**
 * HighlightService — the analysis half of the pipeline.
 *
 * Candidates → scores → LLM refinement (when available) → selection.
 * Each stage is independently testable and the LLM stage is strictly optional:
 * its absence changes quality, never behaviour.
 */
import 'server-only';
import { onFinalsModel, resolveAIProvider } from '@/ai/registry';
import { ProviderError, type AnalysisSegmentOutput } from '@/ai/providers/types';
import { buildCandidates, findSpeechPauses, snapBoundaries, type CandidateWindow } from '@/ai/segmentation';
import { discoverClips } from '@/ai/discovery';
import {
  buildActionCandidates,
  findActionPeaks,
  mergeCandidates,
  windowActionStrength,
} from '@/ai/action';
import type { EnergyEnvelope } from '@/video/audio-energy';
import { scoreCandidate } from '@/ai/scoring';
import { SELECTION_PRESETS, autoClipCount, selectClips } from '@/ai/selection';
import { RANK_LIMIT, applyRanking, rankWithAI } from '@/ai/rank';
import { strangerFactor } from '@/ai/stranger';
import { writeTitles } from '@/ai/titles';
import { applyTaste, nudgeWindow, preferencePrompt, type EdgeHabit, type TasteModel, type ClipExamples } from '@/ai/taste';
import { trimShowTalk } from '@/ai/edges';
import { briefText, buildBrief, type ContentBrief } from '@/ai/brief';
import { boostForRequest, instructionLines, windowInRange, type TimeRange } from '@/ai/instructions';
import { PLAYBOOK, explainKind, guessVideoKind, isMomentKind, type MomentKind } from '@/ai/moment-kinds';
import { buildLines } from '@/ai/discovery';
import { factorLabel } from '@/types';
import { buildDocumentFrequency, generateHook, generateMetadata, generateReason } from '@/ai/metadata';
import type {
  ClipCandidate,
  ProcessingOptions,
  Scene,
  ScoreFactor,
  TranscriptSegmentData,
} from '@/types';
import { round, timeIoU } from '@/lib/utils';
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
  /** What this user's past picks and trims taught (services/feedback). */
  learned?: { taste: TasteModel | null; edges: EdgeHabit | null; examples?: ClipExamples | null } | null;
  /** The project's name, for the brief. */
  title?: string;
  /** Only clip inside this part of the source (the project's processing timeframe). */
  range?: TimeRange | null;
}

export interface AnalyzeResult {
  candidates: ClipCandidate[];
  selected: ClipCandidate[];
  rejected: Array<{ candidate: ClipCandidate; reason: string }>;
  provider: string;
  llmRefined: boolean;
  /** What the AI understood the whole video to be, when a model read it. */
  brief: ContentBrief | null;
  /** What the video was taken to be, and what that changed. */
  niche: NicheDetection & { applied: boolean; label: string | null; rationale: string | null };
  /** How many of the scored candidates came from loudness rather than speech. */
  actionCandidates: number;
  /** The speech-vs-action balance actually used. */
  actionBalance: number;
  /** What the AI read and proposed, when a model was available. */
  discovery: { chunks: number; failedChunks: number; proposed: number; selected: number } | null;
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
        candidates: [], selected: [], rejected: [], provider: 'none', llmRefined: false, brief: null,
        actionCandidates: 0, actionBalance: 0, discovery: null,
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

    let snapped: CandidateWindow[] = mergeCandidates(snapSpeech, actionWindows, { balance: actionBalance }).filter((w) =>
      windowInRange(w, input.range ?? null),
    );

    // --- 1c. Candidates the AI proposes ---------------------------------
    // With a model available, it reads the whole transcript and points at the
    // moments itself, choosing where each clip starts, ends and hooks. Its
    // picks join the pool and are scored like everything else; where one
    // covers the same moment as a heuristic window, the AI's boundaries win,
    // since choosing them is exactly what it was asked to do.
    const { provider } = resolveAIProvider();
    const aiHints = new Map<string, Partial<Record<ScoreFactor, number>>>();
    const aiMeta = new Map<string, { title: string; reason: string; kind: MomentKind | null }>();
    let discovery: AnalyzeResult['discovery'] = null;

    // The brief: one read of the whole transcript, carried by every later
    // request so each slice is judged knowing what the video is.
    let brief: ContentBrief | null = null;
    if (provider.id !== 'heuristic' && segments.length) {
      try {
        brief = await buildBrief(provider, buildLines(segments), {
          kind: 'video',
          title: input.title,
          extra: [niche.applied && niche.label ? `Detected format: ${niche.label}` : null, ...instructionLines(options)].filter(
            (l): l is string => Boolean(l),
          ),
          signal: input.signal,
        });
      } catch (err) {
        input.onDegraded?.(`${provider.label} could not read the whole video for context (${(err as Error).message}); clips are judged excerpt by excerpt.`);
      }
    }
    const context = briefText(brief, [preferencePrompt(input.learned, factorLabel), ...instructionLines(options)]);

    if (provider.id !== 'heuristic' && segments.length) {
      const found = await discoverClips(provider, segments, {
        context: context || undefined,
        minSec: options.minDurationSec,
        maxSec: options.maxDurationSec,
        videoDurationSec,
        language: options.language,
        focus: options.focus,
        signal: input.signal,
        // A local model has one GPU to share; hosted APIs take a few at once.
        concurrency: provider.id === 'ollama' ? 1 : 3,
        onProgress: (f) => input.onProgress?.(0.05 + f * 0.2),
      });
      discovery = { chunks: found.chunks, failedChunks: found.failedChunks, proposed: found.windows.length, selected: 0 };
      if (found.failedChunks === found.chunks && found.chunks > 0) {
        input.onDegraded?.(
          `${provider.label} could not read the transcript (${found.firstError ?? 'no answer'}) — clips were found by the built-in engine alone.`,
        );
      } else if (found.failedChunks > 0) {
        input.onDegraded?.(
          `${provider.label} failed on ${found.failedChunks} of ${found.chunks} parts of the transcript (${found.firstError}); the rest were read.`,
        );
      }
      for (const w of found.windows) {
        const key = `${w.start}:${w.end}`;
        aiHints.set(key, w.ai.hints);
        aiMeta.set(key, { title: w.ai.title, reason: w.ai.reason, kind: w.ai.kind });
      }
      snapped = [
        ...snapped.filter((h) => !found.windows.some((a) => timeIoU(h.start, h.end, a.start, a.end) >= 0.6)),
        ...found.windows.filter((w) => windowInRange(w, input.range ?? null)),
      ];
    }

    if (!snapped.length) {
      return {
        candidates: [], selected: [], rejected: [], provider: 'none', llmRefined: false, brief, niche,
        actionCandidates: 0, actionBalance, discovery,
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
          scenes,
          llmHints: aiHints.get(`${w.start}:${w.end}`),
        },
        options.weights,
      );

      const meta = generateMetadata(w.text, options.focus, df, snapped.length);
      const ai = aiMeta.get(`${w.start}:${w.end}`);
      if (ai?.title) meta.title = ai.title;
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
        ...withKind(ai?.kind ?? null, ai?.reason || generateReason({ score, start: w.start, end: w.end }), score.factors, w.text),
        transcript: w.text,
        hashtags: meta.hashtags,
        keywords: meta.keywords,
        score,
        segmentIndices: w.segmentIndices,
        thumbnailTime: round(w.start + Math.min(2.5, (w.end - w.start) * 0.2), 3),
        origin: w.source ?? 'speech',
      };
    });

    input.onProgress?.(0.55);

    // --- 3. Optional LLM refinement --------------------------------------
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
          // Scores only: titles are written for the clips finally picked (4b).
          judgeOnly: true,
          videoSummary:
            context ||
            segments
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
          aiHints,
          options,
          scenes,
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

    input.onProgress?.(0.8);

    // --- 3b. The finalists, compared side by side ---------------------------
    if (llmRefined) {
      const finalists = [...candidates].sort((a, b) => b.score.total - a.score.total).slice(0, RANK_LIMIT);
      try {
        const standings = await onFinalsModel(provider, (judge) => rankWithAI(
          judge,
          finalists.map((c, i) => ({
            id: `c${i}`,
            title: c.title,
            text: c.transcript,
            durationSec: c.end - c.start,
            context: c.kind && isMomentKind(c.kind) ? `a ${PLAYBOOK[c.kind].label.toLowerCase()}` : null,
          })),
          { mode: 'video', signal: input.signal, context: context || undefined },
        ), input.onDegraded);
        if (standings) {
          candidates = applyRanking(candidates, new Map(finalists.map((c, i) => [c, standings.get(`c${i}`)!])));
        }
      } catch (err) {
        input.onDegraded?.(`${provider.label} could not compare the finalists (${(err as Error).message}); clips keep their individual scores.`);
      }
    }

    // --- 3c. This user's habits, and clean openings and endings -----------
    if (input.learned) candidates = applyTaste(candidates, input.learned.taste);
    const habit = input.learned?.edges ?? null;
    candidates = candidates.map((c) => {
      // Action windows are built around a peak, not a sentence; leave them.
      if (c.origin === 'action') return c;
      // The AI named the line this clip opens on: a habit does not outvote it.
      const edges = habit && c.origin === 'ai' ? { ...habit, startOffset: 0 } : habit;
      const nudged = nudgeWindow(c, edges, segments, {
        lo: input.range?.start ?? 0,
        hi: input.range?.end ?? videoDurationSec,
        minSec: options.minDurationSec,
        maxSec: options.maxDurationSec,
      });
      const w = trimShowTalk(nudged, segments, options.minDurationSec);
      if (w.start === c.start && w.end === c.end) return c;
      const inside = segments.filter((seg) => seg.end > w.start + 0.05 && seg.start < w.end - 0.05);
      const text = inside.map((seg) => seg.text).join(' ').replace(/\s+/g, ' ').trim();
      return {
        ...c,
        ...w,
        transcript: text,
        hook: generateHook(text),
        segmentIndices: inside.map((seg) => seg.index),
        thumbnailTime: round(Math.min(w.end - 0.5, Math.max(w.start + 0.5, c.thumbnailTime)), 3),
      };
    });

    // What the user asked for: without a model, the windows that use its
    // words come up; with one, the request is in every prompt and this only
    // breaks ties.
    candidates = boostForRequest(candidates, options.instructions, llmRefined ? 4 : 12);

    input.onProgress?.(0.85);

    // --- 4. Selection -----------------------------------------------------
    const limit =
      options.clipCount === 'auto' ? autoClipCount(videoDurationSec) : Number(options.clipCount) || 5;
    const preset = SELECTION_PRESETS[options.intensity] ?? SELECTION_PRESETS.balanced;

    // A learning preset may set its own score floor; the two questions of ai/stranger.ts push clips under the usual one.
    const picked = selectClips(candidates, { limit, ...preset, ...(options.minScore !== undefined ? { minScore: options.minScore } : {}) });
    let selected = picked.selected;
    if (!selected.length && (options.minScore !== undefined || llmRefined) && candidates.length) {
      // The floor never leaves a video with nothing: the best clip stays.
      selected = [[...candidates].sort((a, b) => b.score.total - a.score.total)[0]];
    }
    const rejected = picked.rejected;
    if (discovery) discovery.selected = selected.filter((c) => c.origin === 'ai').length;

    // --- 4b. Titles for the picks -----------------------------------------
    // The judge only scored; the clips that ship get their metadata here, in
    // one call that sees them side by side (and so keeps them distinct).
    if (llmRefined && selected.length) {
      try {
        const written = await onFinalsModel(provider, (writer) => writeTitles(
          writer,
          selected.map((c, i) => ({
            id: `p${i}`,
            text: c.transcript,
            kind: c.kind && isMomentKind(c.kind) ? PLAYBOOK[c.kind].label.toLowerCase() : null,
          })),
          { context: context || undefined },
        ), input.onDegraded);
        if (written.size) {
          const titled = selected.map((c, i) => {
            const w = written.get(`p${i}`);
            if (!w) return c;
            return {
              ...c,
              title: w.title,
              hook: w.hook || c.hook,
              description: w.description || c.description,
              hashtags: w.hashtags.length ? w.hashtags : c.hashtags,
            };
          });
          candidates = candidates.map((c) => titled[selected.indexOf(c)] ?? c);
          selected = titled;
        }
      } catch (err) {
        input.onDegraded?.(`${provider.label} could not write the titles (${(err as Error).message}); the clips keep titles drawn from their transcripts.`);
      }
    }

    input.onProgress?.(1);

    return {
      candidates,
      selected,
      rejected,
      provider: provider.id,
      llmRefined,
      brief,
      niche,
      actionCandidates: snapped.filter((w) => w.source === 'action').length,
      actionBalance,
      discovery,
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
    scenes: Scene[];
    /** What the AI said about candidates it proposed, keyed by start:end. */
    aiHints: Map<string, Partial<Record<ScoreFactor, number>>>;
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

    const marked = scoreCandidate(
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
        scenes: context.scenes,
        // The second look refines the first: where it gives no mark for a
        // factor, the mark from discovery stands.
        llmHints: {
          ...(context.aiHints.get(`${candidate.start}:${candidate.end}`) ?? {}),
          ...((output.factors as Partial<Record<ScoreFactor, number>> | undefined) ?? {}),
        },
      },
      context.options.weights,
    );
    // A clip only its own fans would watch pays for it, whatever its hook is worth.
    const score = { ...marked, total: round(marked.total * strangerFactor(output.stranger), 1) };

    refined.set(candidate, {
      ...candidate,
      score,
      title: output.title ?? candidate.title,
      description: output.description ?? candidate.description,
      hook: output.hook ?? candidate.hook,
      hashtags: output.hashtags ?? candidate.hashtags,
      keywords: output.keywords ?? candidate.keywords,
      ...withKind(
        isMomentKind(output.kind) ? output.kind : null,
        output.reason ?? generateReason({ score, start: candidate.start, end: candidate.end }),
        score.factors,
        candidate.transcript,
      ),
    });
  });

  return all.map((c) => refined.get(c) ?? c);
}

export const highlightService = new HighlightService();

/**
 * The kind of ideal moment a clip is — the AI's when it named one, the
 * factors' otherwise — and a reason that says it. The AI's own reason is
 * kept, prefixed with the kind; without one, the reason explains what makes
 * that kind of moment work, then the strengths the scorer found.
 */
function withKind(
  aiKind: MomentKind | null,
  reason: string,
  factors: Record<string, number | undefined>,
  text: string,
): { kind: MomentKind | undefined; reason: string } {
  if (aiKind) return { kind: aiKind, reason: `${PLAYBOOK[aiKind].label}: ${reason}` };
  const guess = guessVideoKind(factors, text);
  // Nothing clear: no label is better than a wrong one.
  if (guess.confidence < 0.4) return { kind: undefined, reason };
  return { kind: guess.kind, reason: `${explainKind(guess)} ${reason}` };
}
