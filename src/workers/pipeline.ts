/**
 * The video processing pipeline.
 *
 * Steps run in order and each one:
 *   - marks itself RUNNING, reports fractional progress, then COMPLETED
 *   - checks for cancellation before starting and at every progress tick
 *   - is skipped outright if it already completed in a previous attempt
 *
 * That last property is what makes retry cheap: a job that failed at RENDERING
 * does not re-transcribe on retry.
 */
import { plainWords } from '@/lib/clean-text';
import { ClipStatus, NotificationLevel, ProjectStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { getStorage } from '@/storage';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { logJob } from '@/services/jobs';
import { step, type PipelineContext } from './steps';
export { JobCancelledError, type PipelineContext } from './steps';
import { videoService } from '@/services/video';
import { transcriptionService, inferSpeakerTurns } from '@/services/transcription';
import { highlightService } from '@/services/highlight';
import { notificationService } from '@/services/notifications';
import { usageService } from '@/services/usage';
import { detectScenes, hasFfmpeg } from '@/video/ffmpeg';
import { getSubjectDetector } from '@/video/subject';
import { nicheProfile } from '@/ai/niche';
import { settleEdges, skipLeadIn, wordsBetween } from '@/ai/edges';
import { resolveAIProvider, resolveTranscriptionProvider } from '@/ai/registry';
import { ollamaHealth, unloadOllamaModel } from '@/ai/providers/ollama';
import { energyAt, sampleAudioEnergy, type EnergyEnvelope } from '@/video/audio-energy';
import { detectFacecam, type FacecamRegion } from '@/video/facecam';
import { CommandCancelledError } from '@/video/process';
import { getPresetConfig } from '@/lib/captions/presets';
import {
  DEFAULT_PROCESSING_OPTIONS,
  type ClipCandidate,
  type ProcessingOptions,
  type Scene,
  type TranscriptSegmentData,
  type TranscriptWord,
} from '@/types';
import { round } from '@/lib/utils';
import { EMPTY_DESIGN } from '@/lib/design/schema';
import { titleLayer } from '@/lib/design/title';
import { AUTO_MIN_PAUSE_SEC, findPauses, type PauseSettings } from '@/lib/pauses';
import { formatClock, processingRange, rangeCovers, segmentsInRange, whisperPrompt } from '@/ai/instructions';
import { toJson } from '@/lib/json';
import { readVodState, vodBounds } from '@/vod/state';
import { analyzeStream } from '@/vod/analyze';
import { frameGrabber } from '@/vod/frames';
import { describeLearned, feedbackService } from '@/services/feedback';
import { autoMusic } from '@/services/music-library';
import { applyNeurons, presetForRun, presetParamsFor } from '@/services/learning';
import { applyPresetParams } from '@/lib/preset-params';
import { refreshEngine } from '@/ai/engine';
import type { ContentBrief } from '@/ai/brief';
import { autoShortsCount } from '@/vod/moments';
import { autoLongCount } from '@/vod/periods';
import { runVodSteps } from './vod';
import { captionClip, frameClip, thumbnailClip } from './clip-finish';

export interface PipelineResult {
  clipsCreated: number;
  transcriptSegments: number;
  candidatesEvaluated: number;
  provider: string;
  degraded: string[];
}

export async function runPipeline(ctx: PipelineContext): Promise<PipelineResult> {
  const degraded: string[] = [];
  const noteDegraded = async (reason: string) => {
    if (degraded.includes(reason)) return;
    degraded.push(reason);
    await logJob(ctx.jobId, 'warn', reason);
  };

  const project = await prisma.project.findUnique({
    where: { id: ctx.projectId },
    include: { video: true, user: true },
  });
  if (!project) throw new AppError('not_found', 'Project not found.');
  if (!project.video) throw new AppError('not_found', 'This project has no video attached.');

  const video = project.video;
  // A learning preset's generation parameters (clip length, zoom, long-video
  // rules) sit on top of what the project chose.
  const projectOptions: ProcessingOptions = {
    ...DEFAULT_PROCESSING_OPTIONS,
    ...((project.options as Partial<ProcessingOptions>) ?? {}),
  };
  const options = applyPresetParams(
    projectOptions,
    await presetParamsFor(projectOptions.learningPreset, project.userId).catch(() => ({})),
  );

  await prisma.project.update({
    where: { id: project.id },
    data: { status: ProjectStatus.PROCESSING, errorMessage: null },
  });

  const ffmpegAvailable = await hasFfmpeg();
  if (!ffmpegAvailable) {
    throw new AppError('ffmpeg_unavailable', 'ffmpeg is not installed, so videos cannot be processed.', {
      action: 'Install ffmpeg (or set FFMPEG_PATH), then retry this job.',
    });
  }

  // --- 0. A live-stream VOD: read the broadcast, fetch its moments --------
  // Everything after this works on the joined moments as an ordinary video.
  if (readVodState(video.vod)) {
    await runVodSteps({ ctx, project, videoId: video.id, options, noteDegraded });
  }

  // --- 1. Validate ---------------------------------------------------------
  await step(ctx, 'validate', async (report) => {
    await report(0.2);
    await videoService.validateAndProbe(video.id, { signal: ctx.signal });
    await report(1);
    await logJob(ctx.jobId, 'info', 'Media validated.', 'validate');
  });

  const probed = await prisma.video.findUniqueOrThrow({ where: { id: video.id } });
  const durationSec = probed.durationSec;
  const vodState = readVodState(probed.vod);
  // The project's timeframe: only that part is transcribed and clipped. A
  // stream picks its own parts (sections), so it does not apply there.
  const range = vodState ? null : processingRange(options, durationSec);

  // --- 2. Audio ------------------------------------------------------------
  await step(ctx, 'audio', async (report) => {
    await videoService.extractAudio(video.id, { signal: ctx.signal, onProgress: report });
    await logJob(ctx.jobId, 'info', 'Audio extracted at 16 kHz mono.', 'audio');
  });

  // --- 2b. Preview proxy ---------------------------------------------------
  // Built before analysis so the editor is usable the moment clips appear.
  //
  // The preview and the scene/loudness pass (5) need only the source file, not
  // the transcript, so they run alongside transcription instead of queueing
  // in front of and behind it. Transcription is the long pole; on most runs
  // both finish inside it and cost no wall-clock time at all.
  const previewRun = step(ctx, 'preview', async (report) => {
    const key = await videoService.generatePreview(video.id, {
      signal: ctx.signal,
      onProgress: report,
    });
    if (key) {
      await logJob(ctx.jobId, 'info', 'Browser preview proxy created.', 'preview');
    } else {
      await noteDegraded(
        'Could not build the preview proxy — the editor will play the original file, which some browsers cannot stream.',
      );
    }
  });

  // --- 5. Scenes and loudness ----------------------------------------------
  // Both read the same file, so they share one fetch out of storage. The
  // loudness envelope is what lets analysis find moments nobody narrated.
  let scenes: Scene[] = [];
  let energy: EnergyEnvelope | undefined;
  const scenesRun = step(ctx, 'scenes', async (report) => {
    const storage = getStorage();
    if (!probed.storageKey) return [] as Scene[];
    const { path: localPath, cleanup } = await storage.toLocalPath(probed.storageKey);
    try {
      await report(0.1);
      const detected = await detectScenes(localPath, durationSec, { signal: ctx.signal });
      await report(0.7);
      await logJob(ctx.jobId, 'info', `${detected.length} scenes detected.`, 'scenes');

      // Best-effort: a video with no audio track, or an ffmpeg that cannot
      // decode it, must not fail the run. Analysis falls back to transcript-only.
      try {
        energy = await sampleAudioEnergy({ filePath: localPath, signal: ctx.signal });
      } catch (err) {
        await logJob(
          ctx.jobId,
          'warn',
          `Could not sample audio loudness (${(err as Error).message}). ` +
            'Clips will be chosen from the transcript alone.',
          'scenes',
        );
      }
      await report(1);
      return detected;
    } finally {
      await cleanup();
    }
  });
  const sidecars = [previewRun, scenesRun];
  // Awaited below; this only keeps a failure from going unhandled meanwhile.
  for (const p of sidecars) p.catch(() => undefined);

  // --- 3. Transcribe -------------------------------------------------------
  let segments: TranscriptSegmentData[] = [];
  try {
    await step(ctx, 'transcribe', async (report) => {
      const existing = await prisma.transcript.findUnique({ where: { videoId: video.id } });
      const existingRange =
        existing && existing.rangeStart !== null && existing.rangeEnd !== null
          ? { start: existing.rangeStart, end: existing.rangeEnd }
          : null;
      if (existing && rangeCovers(existingRange, range)) {
        await report(1);
        await logJob(ctx.jobId, 'info', 'Reusing the existing transcript.', 'transcribe');
        return;
      }
      if (existing) {
        await logJob(ctx.jobId, 'info', 'The timeframe grew past what was transcribed before; transcribing it again.', 'transcribe');
      }
      if (range) {
        await logJob(
          ctx.jobId,
          'info',
          `Transcribing only ${formatClock(range.start)}–${formatClock(range.end)} of the video (the project's timeframe).`,
          'transcribe',
        );
      }

      // whisper.cpp on the GPU needs the video memory a warm local model is
      // holding (keep_alive): hand it back first. It reloads in seconds.
      if (resolveAIProvider().provider.id === 'ollama' && resolveTranscriptionProvider().provider.id === 'local') {
        await unloadOllamaModel();
      }

      const result = await transcriptionService.transcribeVideo(video.id, {
        language: options.language,
        signal: ctx.signal,
        onProgress: report,
        onFallback: (reason) => void noteDegraded(reason),
        prompt: whisperPrompt(options.vocabulary),
        range,
      });

      await transcriptionService.save(
        video.id,
        {
          ...result,
          segments: inferSpeakerTurns(result.segments),
        },
        range,
      );

      await logJob(
        ctx.jobId,
        'info',
        `Transcribed ${result.segments.length} segments with ${result.provider} (${result.language}).`,
        'transcribe',
      );
    });

    segments = segmentsInRange(await transcriptionService.load(video.id), range);
    // A stream's moments come from chat and audio, so a VOD with no speech in
    // it (a silent gameplay stream) still has clips; a video does not.
    if (!segments.length && !vodState) {
      throw new AppError(
        'transcription_failed',
        range
          ? 'No speech was detected in the chosen timeframe of this video.'
          : 'The transcript is empty — no speech was detected in this video.',
        {
          action: range
            ? 'Widen the timeframe in the project settings, then retry.'
            : 'Check that the video contains audible speech, then retry.',
        },
      );
    }

    // --- 4. Speakers ---------------------------------------------------------
    await step(ctx, 'speakers', async (report) => {
      await report(0.5);
      const speakers = await prisma.speaker.count({
        where: { transcript: { videoId: video.id } },
      });
      await report(1);
      await logJob(ctx.jobId, 'info', `${speakers} speaker turn group(s) identified.`, 'speakers');
    });
  } catch (err) {
    // Let the side work settle first, so nothing writes to this job after it
    // is marked failed (a cancel stops it at once: it watches the same signal).
    await Promise.allSettled(sidecars);
    throw err;
  }
  await previewRun;
  scenes = (await scenesRun) ?? [];

  // --- 6+7+8. Analysis, scoring, highlights --------------------------------
  const transcript = await prisma.transcript.findUnique({ where: { videoId: video.id } });

  let analysis:
    | Awaited<ReturnType<typeof highlightService.analyze>>
    | Awaited<ReturnType<typeof analyzeStream>>
    | undefined;

  // The analysis lives only in memory. A run resumed after it finished but
  // before the clips were written has nothing to write them from, so in that
  // case it runs again rather than being skipped as done.
  const clipsWritten =
    (await prisma.jobStep.findUnique({ where: { jobId_key: { jobId: ctx.jobId, key: 'clips' } }, select: { status: true } }))
      ?.status === 'COMPLETED';

  // A local model's speed decides how long this step takes, and a model that
  // does not fit in video memory is the usual reason it crawls. Say so once
  // it has loaded, while the user is still watching the log.
  let healthTimer: NodeJS.Timeout | null = null;
  let healthLogged = false;
  const logModelHealth = async () => {
    if (healthLogged || resolveAIProvider().provider.id !== 'ollama') return;
    const health = await ollamaHealth().catch(() => null);
    if (!health || healthLogged) return;
    healthLogged = true;
    await logJob(ctx.jobId, health.slow ? 'warn' : 'info', health.text, 'analyze').catch(() => {});
    if (health.advice) await noteDegraded(health.advice).catch(() => {});
  };

  await step(ctx, 'analyze', async (report) => {
    // Settings > AI server may have changed in another process.
    await refreshEngine().catch(() => {});
    healthTimer = setTimeout(() => void logModelHealth(), 60_000);
    // What this user's earlier picks and trims taught. Best-effort: a profile
    // that cannot be read means scoring as everyone else gets it.
    const family = vodState ? vodState.mode : 'video';
    const learned = await feedbackService.profile(project.userId, family, vodState?.info.channel ?? null).catch(() => null);
    if (learned && (learned.taste || learned.edges || learned.examples.kept.length + learned.examples.rejected.length >= 2 || (learned.examples.watched?.length ?? 0) >= 2)) {
      await logJob(ctx.jobId, 'info', describeLearned(learned), 'analyze');
    }
    // A learning preset (Settings > Learning) chosen for this project: its
    // neurons scale the score weights, and its examples and summary go to the
    // AI judge next to what the user's own edits taught.
    const preset = await presetForRun(options.learningPreset, project.userId).catch(() => null);
    const scoring = preset
      ? {
          ...applyNeurons(options, preset.neurons),
          instructions: [options.instructions, preset.summary && `What this creator is after (preset "${preset.name}"): ${preset.summary}`]
            .filter(Boolean)
            .join('\n'),
        }
      : options;
    const judgedLike = preset
      ? {
          taste: learned?.taste ?? null,
          edges: learned?.edges ?? null,
          examples: {
            kept: [...preset.examples.kept, ...(learned?.examples.kept ?? [])].slice(0, 6),
            rejected: [...preset.examples.rejected, ...(learned?.examples.rejected ?? [])].slice(0, 6),
            watched: learned?.examples.watched,
            ignored: learned?.examples.ignored,
          },
        }
      : learned;
    if (preset) {
      const strongest = Object.entries(preset.neurons)
        .filter(([, m]) => Math.abs(m - 1) >= 0.15)
        .sort((a, b) => Math.abs(b[1] - 1) - Math.abs(a[1] - 1))
        .slice(0, 4)
        .map(([f, m]) => `${f} x${m}`);
      await logJob(
        ctx.jobId,
        'info',
        `Learning preset "${preset.name}": ${preset.examples.kept.length} example(s) to follow, ${preset.examples.rejected.length} to avoid` +
          (strongest.length ? `; strongest neurons ${strongest.join(', ')}.` : '.'),
        'analyze',
      );
    }
    if (vodState) {
      // The stream algorithm's second half: the moments found from chat and
      // audio, fitted to speech, judged by the AI and scored.
      const bounds = vodBounds(vodState.mode, options);
      // Frames for a model that can see: the joined file is already on disk
      // with local storage, and fetched once otherwise.
      const local = probed.storageKey ? await getStorage().toLocalPath(probed.storageKey).catch(() => null) : null;
      const grabber = local ? await frameGrabber(local.path, { signal: ctx.signal }) : null;
      try {
        const result = await analyzeStream({
          state: vodState,
          segments,
          options: scoring,
          ...(preset ? { learned: judgedLike } : {}),
          minSec: bounds.minSec,
          maxSec: bounds.maxSec,
          target:
            bounds.target ??
            (vodState.mode === 'long' ? autoLongCount(vodState.info.durationSec) : autoShortsCount(vodState.info.durationSec)),
          transcriptionConfidence: transcript?.confidence ?? 0.85,
          energy,
          frameAt: grabber?.grab,
          signal: ctx.signal,
          onProgress: report,
          onDegraded: (reason) => void noteDegraded(reason),
        });
        analysis = result;
        await saveBrief(video.id, result.brief, ctx.jobId);
        await logJob(
          ctx.jobId,
          'info',
          `Read ${result.stream.moments} ${vodState.mode === 'long' ? 'period' : 'moment'}${result.stream.moments === 1 ? '' : 's'} of the stream` +
            (result.stream.judged
              ? `; the AI judged ${result.stream.judged} and passed on ${result.stream.droppedByAi}.`
              : '.') +
            ` ${result.niche.label}: ${result.niche.rationale}`,
          'analyze',
        );
        return;
      } finally {
        await grabber?.dispose();
        await local?.cleanup();
      }
    }

    const videoAnalysis = await highlightService.analyze({
      segments,
      scenes,
      videoDurationSec: durationSec,
      options: scoring,
      transcriptionConfidence: transcript?.confidence ?? 0.85,
      energy,
      learned: judgedLike,
      title: project.name,
      range,
      signal: ctx.signal,
      onProgress: report,
      onDegraded: (reason) => void noteDegraded(reason),
    });
    analysis = videoAnalysis;
    await saveBrief(video.id, videoAnalysis.brief, ctx.jobId);
    // Say what the video was taken to be and why. A niche silently changing
    // clip length and scoring is the kind of thing that looks like a bug when
    // it is not explained.
    if (videoAnalysis.niche.applied) {
      await logJob(
        ctx.jobId,
        'info',
        `Detected ${videoAnalysis.niche.label} (${Math.round(videoAnalysis.niche.confidence * 100)}% confidence` +
          `${videoAnalysis.niche.reasons.length ? `: ${videoAnalysis.niche.reasons.slice(0, 2).join(', ')}` : ''}). ` +
          videoAnalysis.niche.rationale,
        'analyze',
      );
    }
    if (videoAnalysis.discovery && videoAnalysis.discovery.failedChunks < videoAnalysis.discovery.chunks) {
      const d = videoAnalysis.discovery;
      await logJob(
        ctx.jobId,
        'info',
        `The AI read the transcript in ${d.chunks} part${d.chunks === 1 ? '' : 's'} and proposed ${d.proposed} clip${d.proposed === 1 ? '' : 's'}; ` +
          `${d.selected} of the final picks came from it.`,
        'analyze',
      );
    }
    await logJob(
      ctx.jobId,
      'info',
      `Evaluated ${videoAnalysis.candidates.length} candidate windows with ${videoAnalysis.provider}` +
        (videoAnalysis.actionCandidates
          ? `, ${videoAnalysis.actionCandidates} of them found in the audio rather than the transcript.`
          : '.'),
      'analyze',
    );
  }, { skipIfCompleted: clipsWritten });

  // The analysis step covers scoring and highlight detection; mark them so the
  // UI checklist reflects that the work genuinely happened.
  if (healthTimer) clearTimeout(healthTimer);
  await logModelHealth();

  await step(ctx, 'score', async (report) => {
    await report(1);
    const top = analysis?.candidates.slice(0, 1)[0];
    await logJob(
      ctx.jobId,
      'info',
      top ? `Top candidate scored ${Math.round(top.score.total)}/100.` : 'No candidates scored.',
      'score',
    );
  });

  await step(ctx, 'highlights', async (report) => {
    await report(1);
    await logJob(
      ctx.jobId,
      'info',
      `Selected ${analysis?.selected.length ?? 0} highlights (${analysis?.rejected.length ?? 0} rejected as duplicates or low-scoring).`,
      'highlights',
    );
  });

  const selected: ClipCandidate[] = analysis?.selected ?? [];
  if (!selected.length && !clipsWritten) {
    throw new AppError(
      'analysis_failed',
      'No clip met the selection criteria. Try a wider duration range or a lower selection intensity.',
      { action: 'Adjust the project settings and run the analysis again.' },
    );
  }

  // --- 9. Clip records -----------------------------------------------------
  const clipIds: string[] = [];

  await step(ctx, 'clips', async (report) => {
    // Re-running the analysis replaces the clips it made last time, and keeps
    // the ones that have become the user's: edited, rendered or exported.
    // This used to delete only DRAFT clips — but every clip leaves the
    // pipeline READY, so nothing was ever deleted and each re-run added a
    // second set of the same clips.
    await prisma.clip.deleteMany({
      where: {
        projectId: project.id,
        OR: [
          // Left behind by an attempt that failed half-way.
          { status: ClipStatus.DRAFT },
          { untouched: true, status: { not: ClipStatus.RENDERED }, exports: { none: {} } },
        ],
      },
    });

    // The clips that survive keep their place; new ones go after them, and a
    // new clip covering the same moment as a kept one is not made twice.
    const kept = await prisma.clip.findMany({
      where: { projectId: project.id },
      select: { start: true, end: true, index: true },
    });
    const baseIndex = kept.reduce((max, c) => Math.max(max, c.index + 1), 0);
    const covered = (start: number, end: number) =>
      kept.some((c) => {
        const inter = Math.min(end, c.end) - Math.max(start, c.start);
        const union = Math.max(end, c.end) - Math.min(start, c.start);
        return inter > 0 && inter / union > 0.6;
      });
    const toCreate = selected.filter((c) => !covered(c.start, c.end));
    if (toCreate.length < selected.length) {
      await logJob(
        ctx.jobId,
        'info',
        `Kept ${kept.length} clip(s) you had edited or rendered; skipped ${selected.length - toCreate.length} new one(s) covering the same moments.`,
        'clips',
      );
    }

    let settled = 0;
    for (let i = 0; i < toCreate.length; i++) {
      await ctx.checkCancelled();
      const candidate = toCreate[i];
      // The last half-second at each end: into the breath before the first
      // word, out through the one after the last (src/ai/edges.ts). A VOD
      // clip stays inside its section — past it is a different moment.
      const mid = (candidate.start + candidate.end) / 2;
      const section = vodState?.sections.find((sec) => sec.start <= mid && sec.end >= mid);
      const near = wordsBetween(segments, candidate.start - 2, candidate.end + 2);
      // A throat-clearing opening ("so, um, então") goes first, then the edges settle on the breath.
      const edges = settleEdges(
        skipLeadIn(candidate, near),
        near,
        energy,
        section ? { start: section.start, end: section.end } : { start: 0, end: durationSec || candidate.end + 2 },
      );
      if (edges.start !== candidate.start || edges.end !== candidate.end) settled++;
      // The title on screen for the whole clip, when the project asks for it.
      // The title states what the clip is about; the hook is a quote and often
      // makes no sense out of context.
      const headline = options.headline
        ? titleLayer(candidate.title || candidate.hook, options.aspectRatio)
        : null;
      // Dead air between words goes, as an editor would cut it; laughs and
      // gunshots in a gap stay (findPauses keeps loud gaps).
      const pauses = options.cutPauses !== false ? autoPauses(near, edges, energy) : null;
      // A bed that fits what is said, from the music library.
      const music = options.music !== false
        ? await autoMusic(project.userId, { kind: candidate.kind, text: `${candidate.title} ${candidate.transcript}`, seed: `${project.id}:${baseIndex + i}` })
        : null;
      const editorState = {
        ...(headline ? { design: { ...EMPTY_DESIGN, layers: [headline] } } : {}),
        ...(pauses ? { pauses } : {}),
        ...(music ? { audio: { music } } : {}),
      };

      const clip = await prisma.clip.create({
        data: {
          projectId: project.id,
          index: baseIndex + i,
          untouched: true,
          start: edges.start,
          end: edges.end,
          title: plainWords(candidate.title, 'title'),
          description: plainWords(candidate.description, 'description'),
          hook: plainWords(candidate.hook),
          reason: candidate.reason,
          momentKind: candidate.kind ?? null,
          transcript: candidate.transcript.slice(0, 20_000),
          hashtags: candidate.hashtags,
          keywords: candidate.keywords,
          aspectRatio: options.aspectRatio,
          thumbnailTime: candidate.thumbnailTime,
          ...(Object.keys(editorState).length ? { editorState: toJson(editorState) } : {}),
          status: ClipStatus.DRAFT,
          score: {
            create: {
              total: candidate.score.total,
              factors: candidate.score.factors,
              highlights: candidate.score.highlights,
              weights: candidate.score.weights,
              version: candidate.score.version,
            },
          },
        },
      });

      clipIds.push(clip.id);
      await report((i + 1) / toCreate.length);
    }

    await logJob(
      ctx.jobId,
      'info',
      `Created ${clipIds.length} clips${settled ? `; ${settled} had their edges set on the breath before the first word and after the last` : ''}.`,
      'clips',
    );
  });

  // On a resumed run the clips already exist; pick them up. Only the
  // pipeline's own — the steps below rewrite framing and captions, and a clip
  // the user has made their own must come through a re-run untouched.
  const clips = clipIds.length
    ? await prisma.clip.findMany({ where: { id: { in: clipIds } }, orderBy: { index: 'asc' } })
    : await prisma.clip.findMany({ where: { projectId: project.id, untouched: true }, orderBy: { index: 'asc' } });

  // --- 10. Reframe ---------------------------------------------------------
  await step(ctx, 'reframe', async (report) => {
    if (!probed.storageKey || !probed.width || !probed.height) {
      await logJob(ctx.jobId, 'warn', 'Source dimensions unknown — reframing skipped.', 'reframe');
      return;
    }

    const storage = getStorage();
    const { path: localPath, cleanup } = await storage.toLocalPath(probed.storageKey);
    const detector = getSubjectDetector();
    const isGameplay = analysis?.niche.applied === true && analysis.niche.niche === 'gameplay';

    try {
      // A stream recording puts the player's face in a corner, and a face
      // tracker frames the face: the vertical crop came out as the webcam
      // corner and a sliver of the game. Finding the cam once, up front, lets
      // every clip leave it out of the tracking and give it a panel instead.
      let facecam: FacecamRegion | null = null;
      if (isGameplay) {
        try {
          facecam = await detectFacecam({
            filePath: localPath,
            durationSec,
            sourceWidth: probed.width,
            sourceHeight: probed.height,
            signal: ctx.signal,
          });
          if (facecam) {
            await logJob(
              ctx.jobId,
              'info',
              `Found a facecam (${facecam.w}×${facecam.h} at ${facecam.x},${facecam.y}` +
                `${facecam.bordered ? '' : ', estimated from the face'}). ` +
                (options.aspectRatio === '9:16'
                  ? 'Clips get a split layout: the cam on top, the game below.'
                  : 'It is left out of the tracking so the crop follows the game.'),
              'reframe',
            );
          }
        } catch (err) {
          if (err instanceof CommandCancelledError) throw err;
          await noteDegraded(`Facecam detection failed (${(err as Error).message}) — clips use full-frame tracking.`);
        }
      }

      for (let i = 0; i < clips.length; i++) {
        await ctx.checkCancelled();
        const clip = clips[i];

        // A talking head and a gameplay capture want opposite tracking; falls
        // back to the reframer's own defaults when no niche was established.
        const profile =
          analysis?.niche.applied && analysis.niche.niche !== 'unknown' ? nicheProfile(analysis.niche.niche) : null;
        await frameClip({
          clip,
          userId: project.userId,
          localPath,
          sourceWidth: probed.width,
          sourceHeight: probed.height,
          options,
          profile,
          facecam,
          scenes,
          words: wordsBetween(segments, clip.start, clip.end),
          detector,
          signal: ctx.signal,
          noteDegraded,
        });

        await report((i + 1) / clips.length);
      }

      await logJob(
        ctx.jobId,
        'info',
        `Reframed ${clips.length} clips to ${options.aspectRatio} using ${detector.label}.`,
        'reframe',
      );
    } finally {
      await cleanup();
    }
  });

  // --- 11+12. Captions -----------------------------------------------------
  const captionStyle = getPresetConfig(options.captionPreset);

  await step(ctx, 'captions', async (report) => {
    for (let i = 0; i < clips.length; i++) {
      await ctx.checkCancelled();
      const clip = clips[i];

      await captionClip(clip, segments, captionStyle);
      await report((i + 1) / clips.length);
    }
    await logJob(ctx.jobId, 'info', `Generated captions for ${clips.length} clips.`, 'captions');
  });

  await step(ctx, 'styling', async (report) => {
    await report(0.5);
    const style = await prisma.captionStyle.findFirst({
      where: { presetKey: options.captionPreset, isSystem: true },
    });
    if (style) {
      await prisma.clip.updateMany({
        where: { projectId: project.id },
        data: { captionStyleId: style.id },
      });
    }
    await report(1);
    await logJob(ctx.jobId, 'info', `Applied the "${options.captionPreset}" caption style.`, 'styling');
  });

  // --- 13. Thumbnails ------------------------------------------------------
  await step(ctx, 'thumbnails', async (report) => {
    if (!probed.storageKey) return;
    const storage = getStorage();
    const { path: localPath, cleanup } = await storage.toLocalPath(probed.storageKey);
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-thumbs-'));

    try {
      for (let i = 0; i < clips.length; i++) {
        await ctx.checkCancelled();
        const clip = clips[i];
        await thumbnailClip({
          clip,
          localPath,
          workDir,
          userId: project.userId,
          projectId: project.id,
          signal: ctx.signal,
          noteDegraded,
        });

        await report((i + 1) / clips.length);
      }

      await videoService.generatePoster(video.id, Math.min(3, durationSec / 2), { signal: ctx.signal });
      await logJob(ctx.jobId, 'info', 'Thumbnails generated.', 'thumbnails');
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
      await cleanup();
    }
  });

  // --- Finish --------------------------------------------------------------
  await prisma.project.update({
    where: { id: project.id },
    data: { status: ProjectStatus.READY, errorMessage: null },
  });

  await usageService.record(project.userId, {
    videosProcessed: 1,
    clipsGenerated: clips.length,
    minutesProcessed: round(durationSec / 60, 2),
  });
  await usageService.refreshStorage(project.userId).catch(() => 0);

  await notificationService.notify({
    userId: project.userId,
    kind: 'project',
    data: { clipTitle: project.name },
    level: NotificationLevel.SUCCESS,
    title: clips.length === 1 ? '1 clipe pronto' : `${clips.length} clipes prontos`,
    body: project.name,
    href: `/projects/${project.id}`,
  });

  return {
    clipsCreated: clips.length,
    transcriptSegments: segments.length,
    candidatesEvaluated: analysis?.candidates.length ?? 0,
    provider: analysis?.provider ?? 'heuristic',
    degraded,
  };
}

/** Keep what the AI understood, for the project page and later title rewrites. */
async function saveBrief(videoId: string, brief: ContentBrief | null, jobId: string): Promise<void> {
  if (!brief) return;
  await prisma.video.update({ where: { id: videoId }, data: { brief: toJson(brief) } });
  await logJob(jobId, 'info', `The AI read the whole video first: ${brief.summary}`, 'analyze');
}

/**
 * The pauses a new clip starts with cut. Loudness is measured against the
 * clip's own peak, as the editor's pause tool does, so a quiet stream and a
 * loud one are judged alike. Null when there is nothing to cut.
 */
function autoPauses(
  words: TranscriptWord[],
  range: { start: number; end: number },
  energy: EnergyEnvelope | undefined,
): PauseSettings | null {
  let loudness: ((a: number, b: number) => number) | undefined;
  if (energy) {
    let peak = 0;
    for (let t = range.start; t < range.end; t += 1 / energy.hz) peak = Math.max(peak, energyAt(energy, t));
    if (peak > 0) {
      loudness = (a, b) => {
        let sum = 0;
        let n = 0;
        for (let t = a; t < b; t += 1 / energy.hz) {
          sum += energyAt(energy, t);
          n++;
        }
        return n ? sum / n / peak : 0;
      };
    }
  }
  const ranges = findPauses({ words, clipStart: range.start, clipEnd: range.end, minPauseSec: AUTO_MIN_PAUSE_SEC, loudness });
  return ranges.length ? { enabled: true, minPauseSec: AUTO_MIN_PAUSE_SEC, ranges } : null;
}
