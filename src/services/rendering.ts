/**
 * RenderingService — turning a clip's edit state into a finished MP4.
 */
import 'server-only';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ClipStatus, JobStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { AppError, errors } from '@/lib/errors';
import { getStorage, storageKeys } from '@/storage';
import { hasFfmpeg, probeMedia } from '@/video/ffmpeg';
import { renderClip, renderPoster } from '@/video/render';
import { isPlanStale } from '@/video/reframe';
import { resolveAIProvider } from '@/ai/registry';
import { unloadOllamaModel } from '@/ai/providers/ollama';
import { outputFps } from '@/video/encoder';
import { CommandCancelledError } from '@/video/process';
import type { AspectRatio, RenderSpec, ReframePlan } from '@/types';
import { captionsShown, type EditorState } from '@/lib/editor-state';
import { autoZoomEnabled } from '@/lib/user-settings';
import { planSfx } from '@/lib/sfx';
import { resolveMusic, speechRanges } from '@/lib/music';
import { cueWords } from '@/lib/captions/build';
import { fromJson, fromJsonOr, toJson } from '@/lib/json';
import { captionService } from './caption';
import { autoReframe } from './reframe';
import { renderDedupeKey } from './jobs';

export class RenderingService {
  /**
   * Freeze everything a render depends on into a spec.
   * Doing this once, up front, is what makes a re-render reproducible and what
   * stops a mid-render edit from producing a half-old, half-new video.
   */
  async buildSpec(clipId: string, aspectRatio?: AspectRatio): Promise<RenderSpec> {
    const clip = await prisma.clip.findUnique({
      where: { id: clipId },
      include: { project: { include: { video: true, brandKit: true } } },
    });
    if (!clip) throw errors.notFound('Clip');

    const video = clip.project.video;
    if (!video?.storageKey) throw new AppError('not_found', 'The source video is missing from storage.');

    const aspect = (aspectRatio ?? clip.aspectRatio) as AspectRatio;
    const [captions, captionStyle] = await Promise.all([
      captionService.resolveCues(clipId),
      captionService.resolveStyle(clipId),
    ]);

    const editorState = fromJsonOr<EditorState>(clip.editorState, {});
    const brandKit = clip.project.brandKit;
    const options = clip.project.options as { applyBrandKit?: boolean; captions?: boolean } | null;

    const watermark =
      options?.applyBrandKit !== false && brandKit?.watermarkEnabled && brandKit.logoKey
        ? {
            key: brandKit.logoKey,
            position: brandKit.watermarkPosition,
            opacity: brandKit.watermarkOpacity,
            scale: brandKit.watermarkScale,
          }
        : null;

    // Music: the track must still be in this user's library.
    const musicSettings = resolveMusic(editorState.audio?.music);
    const track = musicSettings
      ? await prisma.musicTrack.findFirst({ where: { id: musicSettings.trackId, userId: clip.project.userId } })
      : null;
    const music =
      musicSettings && track?.storageKey
        ? {
            key: track.storageKey,
            volume: musicSettings.volume,
            duck: musicSettings.duck,
            duckLevel: musicSettings.duckLevel,
            offsetSec: musicSettings.offsetSec % Math.max(1, track.durationSec),
            // From every cue, shown or not: the music ducks under speech
            // whether or not the words are on screen.
            speech: speechRanges(captions.flatMap((c) => cueWords(c))),
          }
        : null;

    const autoZoom =
      editorState.autoZoomOff || !(await autoZoomEnabled(clip.project.userId)) ? null : (editorState.autoZoom ?? null);
    const shownCaptions = captionsShown(editorState, options) ? captions : [];
    const sfx = editorState.sfxOff
      ? null
      : planSfx({ zoomKeyframes: autoZoom?.keyframes, cues: shownCaptions, duration: clip.end - clip.start });

    return {
      clipId,
      sourceKey: video.storageKey,
      start: clip.start,
      end: clip.end,
      aspectRatio: aspect,
      reframe: fromJson<ReframePlan>(clip.reframe) ?? null,
      captions: shownCaptions,
      captionStyle,
      overlays: editorState.overlays ?? [],
      watermark,
      zoom: editorState.zoom ?? 1,
      autoZoom,
      audio: editorState.audio ?? null,
      music,
      sfx: sfx?.length ? sfx : null,
      layout: editorState.layout ?? null,
      pauses: editorState.pauses ?? null,
      sourceWidth: video.width || undefined,
      sourceHeight: video.height || undefined,
      fps: outputFps(video.fps),
    };
  }

  /**
   * Queue a render. Two clicks on "Render" produce one job, because the unique
   * dedupeKey rejects the second — the caller gets the in-flight job back.
   */
  async enqueue(clipId: string, aspectRatio?: AspectRatio): Promise<{ jobId: string; created: boolean }> {
    const clip = await prisma.clip.findUnique({ where: { id: clipId } });
    if (!clip) throw errors.notFound('Clip');
    if (clip.end - clip.start < 0.5) {
      throw errors.validation('The clip is too short to render.');
    }

    const aspect = (aspectRatio ?? clip.aspectRatio) as AspectRatio;
    const dedupeKey = renderDedupeKey(clipId, aspect);

    const existing = await prisma.renderJob.findUnique({ where: { dedupeKey } });
    if (existing) {
      if (existing.status === JobStatus.PENDING || existing.status === JobStatus.RUNNING) {
        return { jobId: existing.id, created: false };
      }
      await prisma.renderJob.update({ where: { id: existing.id }, data: { dedupeKey: null } });
    }

    const spec = await this.buildSpec(clipId, aspect);

    try {
      const job = await prisma.renderJob.create({
        data: {
          clipId,
          aspectRatio: aspect,
          spec: toJson(spec),
          status: JobStatus.PENDING,
          dedupeKey,
        },
      });
      await prisma.clip.update({
        where: { id: clipId },
        data: { status: ClipStatus.RENDERING, errorMessage: null },
      });
      return { jobId: job.id, created: true };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const winner = await prisma.renderJob.findUnique({ where: { dedupeKey } });
        if (winner) return { jobId: winner.id, created: false };
      }
      throw err;
    }
  }

  /** Execute a queued render. Called only by the worker. */
  async execute(
    renderJobId: string,
    options: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {},
  ): Promise<{ outputKey: string; posterKey: string | null; sizeBytes: number; durationSec: number }> {
    if (!(await hasFfmpeg())) {
      throw new AppError('ffmpeg_unavailable', 'ffmpeg is not installed, so clips cannot be rendered.', {
        action: 'Install ffmpeg (or set FFMPEG_PATH) and retry the render.',
      });
    }

    const job = await prisma.renderJob.findUnique({
      where: { id: renderJobId },
      include: { clip: { include: { project: true } } },
    });
    if (!job) throw errors.notFound('Render job');

    let spec = job.spec as unknown as RenderSpec;
    const storage = getStorage();
    const userId = job.clip.project.userId;
    const projectId = job.clip.projectId;

    const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-out-'));
    const outputPath = path.join(workDir, 'clip.mp4');
    const posterPath = path.join(workDir, 'poster.jpg');

    const source = await storage.toLocalPath(spec.sourceKey);
    let watermark: { path: string; cleanup: () => Promise<void> } | null = null;
    let music: { path: string; cleanup: () => Promise<void> } | null = null;

    try {
      if (spec.watermark) {
        watermark = await storage.toLocalPath(spec.watermark.key).catch(() => null);
      }
      // A track deleted since the render was queued: render without music.
      if (spec.music) music = await storage.toLocalPath(spec.music.key).catch(() => null);

      // NVENC needs video memory too, and on a 4 GB card a warm local model
      // leaves it none: the encode then fails over to the CPU. Hand it back
      // first, as before whisper; it reloads in seconds when next needed.
      if (resolveAIProvider().provider.id === 'ollama') await unloadOllamaModel();

      spec = await this.refreshStaleReframe(spec, source.path, options.signal);

      await renderClip({
        inputPath: source.path,
        outputPath,
        spec,
        watermarkPath: watermark?.path ?? null,
        musicPath: music?.path ?? null,
        sourceWidth: spec.sourceWidth,
        sourceHeight: spec.sourceHeight,
        signal: options.signal,
        onProgress: options.onProgress ? (p) => options.onProgress!(p.fraction) : undefined,
      });

      const probe = await probeMedia(outputPath).catch(() => null);

      const outputKey = storageKeys.render(userId, projectId, renderJobId, `clip-${spec.aspectRatio.replace(':', 'x')}.mp4`);
      const stored = await storage.putFile(outputKey, outputPath, 'video/mp4');

      let posterKey: string | null = null;
      try {
        await renderPoster({
          inputPath: source.path,
          outputPath: posterPath,
          spec,
          timeSec: Math.min(1.5, (spec.end - spec.start) * 0.2),
          signal: options.signal,
        });
        posterKey = storageKeys.clip(userId, projectId, spec.clipId, `poster-${renderJobId}.jpg`);
        await storage.putFile(posterKey, posterPath, 'image/jpeg');
      } catch {
        // The clip is still valid without a fresh poster.
        posterKey = null;
      }

      return {
        outputKey,
        posterKey,
        sizeBytes: stored.sizeBytes,
        durationSec: probe?.durationSec ?? spec.end - spec.start,
      };
    } catch (err) {
      if (err instanceof CommandCancelledError) throw err;
      throw new AppError('render_failed', `Rendering failed: ${(err as Error).message}`, {
        cause: err,
        retryable: true,
        action: 'Check the render logs, then retry.',
      });
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
      await source.cleanup();
      await watermark?.cleanup();
      await music?.cleanup();
    }
  }

  /**
   * Re-plan an automatic crop that no longer covers the clip — the clip was
   * extended after it was framed — so the new seconds are not rendered with
   * the subject half out of frame. The fresh plan is saved on the clip too,
   * unless the clip has been edited again since the render was queued.
   * Failing here keeps the old plan: a slightly off crop beats no render.
   */
  private async refreshStaleReframe(spec: RenderSpec, sourcePath: string, signal?: AbortSignal): Promise<RenderSpec> {
    const width = spec.sourceWidth ?? spec.reframe?.sourceWidth;
    const height = spec.sourceHeight ?? spec.reframe?.sourceHeight;
    if (!width || !height || !isPlanStale(spec.reframe, spec.start, spec.end)) return spec;
    try {
      const { plan } = await autoReframe({
        filePath: sourcePath,
        sourceWidth: width,
        sourceHeight: height,
        aspectRatio: spec.aspectRatio,
        start: spec.start,
        end: spec.end,
        facecam: spec.layout?.kind === 'split' ? spec.layout.cam : null,
        signal,
      });
      await prisma.clip.updateMany({
        where: { id: spec.clipId, start: spec.start, end: spec.end },
        data: { reframe: toJson(plan) },
      });
      return { ...spec, reframe: plan };
    } catch (err) {
      if (err instanceof CommandCancelledError) throw err;
      return spec;
    }
  }

  async requestCancel(renderJobId: string) {
    const job = await prisma.renderJob.findUnique({ where: { id: renderJobId } });
    if (!job) throw errors.notFound('Render job');
    const terminal: JobStatus[] = [JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED];
    if (terminal.includes(job.status)) {
      throw errors.conflict('That render has already finished.');
    }

    await prisma.renderJob.update({ where: { id: renderJobId }, data: { cancelRequested: true } });

    if (job.status === JobStatus.PENDING) {
      await prisma.$transaction([
        prisma.renderJob.update({
          where: { id: renderJobId },
          data: { status: JobStatus.CANCELLED, finishedAt: new Date(), dedupeKey: null },
        }),
        prisma.clip.update({ where: { id: job.clipId }, data: { status: ClipStatus.READY } }),
      ]);
    }
  }
}

export const renderingService = new RenderingService();
