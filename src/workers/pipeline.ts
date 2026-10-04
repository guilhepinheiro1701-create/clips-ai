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
import { ClipStatus, JobStepStatus, NotificationLevel, ProjectStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { AppError, toAppError } from '@/lib/errors';
import { getStorage, storageKeys } from '@/storage';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  completeStep,
  failStep,
  logJob,
  skipStep,
  startStep,
  updateStepProgress,
} from '@/services/jobs';
import { videoService } from '@/services/video';
import { transcriptionService, inferSpeakerTurns } from '@/services/transcription';
import { highlightService } from '@/services/highlight';
import { notificationService } from '@/services/notifications';
import { usageService } from '@/services/usage';
import { detectScenes, extractFrame, hasFfmpeg } from '@/video/ffmpeg';
import { getSubjectDetector } from '@/video/subject';
import { fromJsonOr } from '@/lib/json';
import { nicheProfile } from '@/ai/niche';
import { planAutoZoom, type ZoomPlan } from '@/ai/zoom';
import { sampleAudioEnergy, type EnergyEnvelope } from '@/video/audio-energy';
import { detectFacecam, insideRegion, type FacecamRegion } from '@/video/facecam';
import { DEFAULT_CAM_SHARE, layoutSupported } from '@/lib/layout';
import { planReframe } from '@/video/reframe';
import { CommandCancelledError } from '@/video/process';
import { buildClipCaptions } from '@/lib/captions/build';
import { getPresetConfig } from '@/lib/captions/presets';
import {
  DEFAULT_PROCESSING_OPTIONS,
  type ClipCandidate,
  type PipelineStepKey,
  type ProcessingOptions,
  type Scene,
  type TranscriptSegmentData,
} from '@/types';
import { round } from '@/lib/utils';

export class JobCancelledError extends Error {
  constructor() {
    super('Job cancelled');
    this.name = 'JobCancelledError';
  }
}

export interface PipelineContext {
  jobId: string;
  projectId: string;
  signal: AbortSignal;
  /** Throws JobCancelledError if the user asked to stop. */
  checkCancelled: () => Promise<void>;
}

/** Progress writes are throttled: one DB round trip per 900 ms per step. */
function throttleProgress(jobId: string, key: PipelineStepKey) {
  let last = 0;
  let pending: number | null = null;
  return async (fraction: number) => {
    pending = fraction;
    const now = Date.now();
    if (now - last < 900 && fraction < 1) return;
    last = now;
    const value = pending;
    pending = null;
    await updateStepProgress(jobId, key, value).catch(() => {});
  };
}

/**
 * Run one step, honouring resume semantics and translating cancellation.
 * Returns the value the step produced, or `undefined` when it was skipped.
 */
async function step<T>(
  ctx: PipelineContext,
  key: PipelineStepKey,
  fn: (report: (fraction: number) => Promise<void>) => Promise<T>,
  options: { skipIfCompleted?: boolean } = {},
): Promise<T | undefined> {
  await ctx.checkCancelled();

  if (options.skipIfCompleted !== false) {
    const existing = await prisma.jobStep.findUnique({
      where: { jobId_key: { jobId: ctx.jobId, key } },
      select: { status: true },
    });
    if (existing?.status === JobStepStatus.COMPLETED) {
      await logJob(ctx.jobId, 'debug', `Step "${key}" already completed — resuming past it.`, key);
      return undefined;
    }
  }

  await startStep(ctx.jobId, key);
  const report = throttleProgress(ctx.jobId, key);

  try {
    const result = await fn(report);
    await completeStep(ctx.jobId, key);
    return result;
  } catch (err) {
    if (err instanceof JobCancelledError || err instanceof CommandCancelledError) {
      throw new JobCancelledError();
    }
    const appError = toAppError(err);
    await failStep(ctx.jobId, key, appError.message);
    await logJob(ctx.jobId, 'error', `${key} failed: ${appError.message}`, key, {
      code: appError.code,
    });
    throw appError;
  }
}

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
  const options: ProcessingOptions = {
    ...DEFAULT_PROCESSING_OPTIONS,
    ...((project.options as Partial<ProcessingOptions>) ?? {}),
  };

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

  // --- 1. Validate ---------------------------------------------------------
  await step(ctx, 'validate', async (report) => {
    await report(0.2);
    await videoService.validateAndProbe(video.id, { signal: ctx.signal });
    await report(1);
    await logJob(ctx.jobId, 'info', 'Media validated.', 'validate');
  });

  const probed = await prisma.video.findUniqueOrThrow({ where: { id: video.id } });
  const durationSec = probed.durationSec;

  // --- 2. Audio ------------------------------------------------------------
  await step(ctx, 'audio', async (report) => {
    await videoService.extractAudio(video.id, { signal: ctx.signal, onProgress: report });
    await logJob(ctx.jobId, 'info', 'Audio extracted at 16 kHz mono.', 'audio');
  });

  // --- 2b. Preview proxy ---------------------------------------------------
  // Built before analysis so the editor is usable the moment clips appear.
  await step(ctx, 'preview', async (report) => {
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

  // --- 3. Transcribe -------------------------------------------------------
  await step(ctx, 'transcribe', async (report) => {
    const existing = await prisma.transcript.findUnique({ where: { videoId: video.id } });
    if (existing) {
      await report(1);
      await logJob(ctx.jobId, 'info', 'Reusing the existing transcript.', 'transcribe');
      return;
    }

    const result = await transcriptionService.transcribeVideo(video.id, {
      language: options.language,
      signal: ctx.signal,
      onProgress: report,
      onFallback: (reason) => void noteDegraded(reason),
    });

    await transcriptionService.save(video.id, {
      ...result,
      segments: inferSpeakerTurns(result.segments),
    });

    await logJob(
      ctx.jobId,
      'info',
      `Transcribed ${result.segments.length} segments with ${result.provider} (${result.language}).`,
      'transcribe',
    );
  });

  const segments: TranscriptSegmentData[] = await transcriptionService.load(video.id);
  if (!segments.length) {
    throw new AppError('transcription_failed', 'The transcript is empty — no speech was detected in this video.', {
      action: 'Check that the video contains audible speech, then retry.',
    });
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

  // --- 5. Scenes and loudness ----------------------------------------------
  // Both read the same file, so they share one fetch out of storage. The
  // loudness envelope is what lets analysis find moments nobody narrated.
  let scenes: Scene[] = [];
  let energy: EnergyEnvelope | undefined;
  const sceneResult = await step(ctx, 'scenes', async (report) => {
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
  scenes = sceneResult ?? [];

  // --- 6+7+8. Analysis, scoring, highlights --------------------------------
  const transcript = await prisma.transcript.findUnique({ where: { videoId: video.id } });

  let analysis: Awaited<ReturnType<typeof highlightService.analyze>> | undefined;

  await step(ctx, 'analyze', async (report) => {
    analysis = await highlightService.analyze({
      segments,
      scenes,
      videoDurationSec: durationSec,
      options,
      transcriptionConfidence: transcript?.confidence ?? 0.85,
      energy,
      signal: ctx.signal,
      onProgress: report,
      onDegraded: (reason) => void noteDegraded(reason),
    });
    // Say what the video was taken to be and why. A niche silently changing
    // clip length and scoring is the kind of thing that looks like a bug when
    // it is not explained.
    if (analysis.niche.applied) {
      await logJob(
        ctx.jobId,
        'info',
        `Detected ${analysis.niche.label} (${Math.round(analysis.niche.confidence * 100)}% confidence` +
          `${analysis.niche.reasons.length ? `: ${analysis.niche.reasons.slice(0, 2).join(', ')}` : ''}). ` +
          analysis.niche.rationale,
        'analyze',
      );
    }
    if (analysis.discovery && analysis.discovery.failedChunks < analysis.discovery.chunks) {
      const d = analysis.discovery;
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
      `Evaluated ${analysis.candidates.length} candidate windows with ${analysis.provider}` +
        (analysis.actionCandidates
          ? `, ${analysis.actionCandidates} of them found in the audio rather than the transcript.`
          : '.'),
      'analyze',
    );
  });

  // The analysis step covers scoring and highlight detection; mark them so the
  // UI checklist reflects that the work genuinely happened.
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
  if (!selected.length) {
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

    for (let i = 0; i < toCreate.length; i++) {
      await ctx.checkCancelled();
      const candidate = toCreate[i];

      const clip = await prisma.clip.create({
        data: {
          projectId: project.id,
          index: baseIndex + i,
          untouched: true,
          start: candidate.start,
          end: candidate.end,
          title: candidate.title,
          description: candidate.description,
          hook: candidate.hook,
          reason: candidate.reason,
          transcript: candidate.transcript.slice(0, 20_000),
          hashtags: candidate.hashtags,
          keywords: candidate.keywords,
          aspectRatio: options.aspectRatio,
          thumbnailTime: candidate.thumbnailTime,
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

    await logJob(ctx.jobId, 'info', `Created ${clipIds.length} clips.`, 'clips');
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

        let detections: Awaited<ReturnType<typeof detector.detect>> = [];
        try {
          detections = await detector.detect({
            filePath: localPath,
            start: clip.start,
            duration: clip.end - clip.start,
            fps: 2,
            signal: ctx.signal,
          });
        } catch (err) {
          if (err instanceof CommandCancelledError) throw err;
          await noteDegraded(
            `Subject detection failed for one clip (${(err as Error).message}) — that clip uses a centred crop.`,
          );
        }

        // The cam has a panel of its own; the crop follows everything else.
        if (facecam) {
          const cam = facecam;
          detections = detections.filter((d) => !insideRegion(d.x, d.y, cam, probed.width!, probed.height!));
        }

        // A talking head and a gameplay capture want opposite tracking: one
        // should hold still and ignore small movement, the other has to keep
        // up or it frames the wrong half of the screen. Falls back to the
        // reframer's own defaults when no niche was established.
        const profile =
          analysis?.niche.applied && analysis.niche.niche !== 'unknown'
            ? nicheProfile(analysis.niche.niche)
            : null;
        const framing = profile?.reframe ?? null;

        const plan = planReframe({
          aspectRatio: options.aspectRatio,
          sourceWidth: probed.width,
          sourceHeight: probed.height,
          detections,
          start: clip.start,
          end: clip.end,
          ...(framing ? { smoothing: framing.responsiveness, tolerancePx: framing.tolerancePx } : {}),
        });

        // Plan the punch-ins from the clip's own loudness. Failing here costs
        // the zoom, not the clip, so it never takes the render down with it.
        let autoZoom: ZoomPlan | null = null;
        if (profile) {
          try {
            const envelope = await sampleAudioEnergy({
              filePath: localPath,
              start: clip.start,
              duration: clip.end - clip.start,
              signal: ctx.signal,
            });
            const planned = planAutoZoom({
              start: clip.start,
              end: clip.end,
              envelope: { ...envelope, startSec: clip.start },
              style: profile.zoom,
              sceneCuts: scenes.map((s) => s.start),
            });
            if (planned.keyframes.length) autoZoom = planned;
          } catch (err) {
            if (err instanceof CommandCancelledError) throw err;
            await noteDegraded(
              `Auto-zoom could not be planned for one clip (${(err as Error).message}) — it renders without it.`,
            );
          }
        }

        // The cam region is kept even when the layout is full frame, so the
        // editor can offer the split without detecting again.
        const layoutState = facecam
          ? {
              facecam: { x: facecam.x, y: facecam.y, w: facecam.w, h: facecam.h },
              ...(layoutSupported(options.aspectRatio)
                ? {
                    layout: {
                      kind: 'split',
                      cam: { x: facecam.x, y: facecam.y, w: facecam.w, h: facecam.h },
                      camShare: DEFAULT_CAM_SHARE,
                      camPosition: 'top',
                    },
                  }
                : {}),
            }
          : {};

        await prisma.clip.update({
          where: { id: clip.id },
          data: {
            reframe: plan as unknown as object,
            ...(autoZoom || facecam
              ? {
                  editorState: {
                    ...(fromJsonOr<Record<string, unknown>>(clip.editorState, {})),
                    ...(autoZoom ? { autoZoom: { keyframes: autoZoom.keyframes, punches: autoZoom.punches } } : {}),
                    ...layoutState,
                  } as unknown as object,
                }
              : {}),
          },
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

      const cues = buildClipCaptions(segments, clip.start, clip.end, captionStyle, {
        keywords: clip.keywords,
      });

      await prisma.clip.update({
        where: { id: clip.id },
        data: { captions: cues as unknown as object },
      });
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
        const framePath = path.join(workDir, `clip-${clip.id}.jpg`);

        try {
          await extractFrame(localPath, framePath, clip.thumbnailTime || clip.start + 1, {
            width: 640,
            signal: ctx.signal,
          });
          const key = storageKeys.clip(project.userId, project.id, clip.id, 'thumb.jpg');
          await storage.putFile(key, framePath, 'image/jpeg');
          await prisma.clip.update({
            where: { id: clip.id },
            data: { thumbnailKey: key, status: ClipStatus.READY },
          });
        } catch (err) {
          if (err instanceof CommandCancelledError) throw err;
          // A missing thumbnail must not hold back a perfectly good clip.
          await prisma.clip.update({ where: { id: clip.id }, data: { status: ClipStatus.READY } });
          await noteDegraded(`Thumbnail generation failed for one clip: ${(err as Error).message}`);
        }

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
    level: NotificationLevel.SUCCESS,
    title: `${clips.length} clip${clips.length === 1 ? '' : 's'} ready`,
    body: `"${project.name}" finished processing.`,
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
