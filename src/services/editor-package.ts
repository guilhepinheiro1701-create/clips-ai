/**
 * A clip packed for a desktop editor (Premiere Pro, DaVinci Resolve): one ZIP
 * that works on another computer.
 *
 *   <name>.xml        the timeline (Final Cut Pro 7 XML), pointing at media/,
 *                     in layers an editor can change one at a time:
 *                       V1  the source, cut like the clip, scaled to fill
 *                       V2  the framed video (tracking, facecam split), with
 *                           the auto-zoom as Scale keyframes
 *                       V3  the captions over a transparent frame
 *                       A1/A2 the source audio
 *   <name>.srt        its captions as text, pauses cut like the timeline, to
 *                     import as an editable caption track
 *   media/<name> - source.mp4    only the clip's stretch of the source, with
 *                     a little room either side for trimming in the editor
 *   media/<name> - framed.mp4    the V2 layer
 *   media/<name> - captions.mov  the V3 layer (QuickTime Animation, alpha)
 *   media/<name> - render.mp4    the finished clip, when one was rendered
 *
 * A bare timeline XML points at the source on the server's disk, which the
 * editor on a PC cannot open; on a home server the source can be a
 * multi-hour stream nobody wants to download for one clip.
 */
import 'server-only';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { JobStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { fromJsonOr, toJson } from '@/lib/json';
import { clipRemovals, outputDuration, remapCues, remapZoomKeyframes } from '@/lib/pauses';
import { zoomAt } from '@/lib/zoom-curve';
import { buildSrt } from '@/lib/captions/ass';
import { buildXmeml, type XmemlLayer } from '@/lib/xmeml';
import { writeZip, type ZipEntry } from '@/lib/zip';
import { getStorage } from '@/storage';
import { encoderArgs, pickEncoder } from '@/video/encoder';
import { runCommand } from '@/video/process';
import { renderCaptionLayer, renderClip } from '@/video/render';
import { ASPECT_DIMENSIONS, type AspectRatio } from '@/types';
import type { EditorState } from '@/lib/editor-state';
import { captionService } from './caption';
import { renderingService } from './rendering';

/** Seconds of source kept before and after the clip, for trimming in the editor. */
export const HANDLE_SEC = 2;

export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 80) || 'clip';

export interface EditorPackage {
  path: string;
  filename: string;
  cleanup: () => Promise<void>;
}

export async function buildEditorPackage(clipId: string, signal?: AbortSignal): Promise<EditorPackage> {
  const clip = await prisma.clip.findUniqueOrThrow({ where: { id: clipId }, include: { project: { include: { video: true } } } });
  const video = clip.project.video;
  if (!video?.storageKey) throw new AppError('not_found', 'The source video is missing from storage.');

  const name = safeName(clip.title);
  const state = fromJsonOr<EditorState>(clip.editorState, {});
  const removed = state.pauses?.enabled ? clipRemovals(state.pauses.ranges ?? [], clip.start, clip.end) : [];

  // The stretch of source the package carries; times in it start at 0.
  const from = Math.max(0, clip.start - HANDLE_SEC);
  const to = Math.min(video.durationSec || clip.end + HANDLE_SEC, clip.end + HANDLE_SEC);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-package-'));
  const cleanups: Array<() => Promise<void>> = [() => rm(dir, { recursive: true, force: true })];
  const cleanup = async () => {
    for (const fn of cleanups.reverse()) await fn().catch(() => {});
  };

  try {
    const storage = getStorage();
    const source = await storage.toLocalPath(video.storageKey);
    cleanups.push(source.cleanup);

    // Re-encoded rather than stream-copied: a copy can only start on a
    // keyframe, which would shift every time in the XML by an unknown amount.
    const mediaName = `${name} - source.mp4`;
    const sourceOut = path.join(dir, 'source.mp4');
    const encoder = await pickEncoder();
    const hasAudio = Boolean(video.audioCodec ?? video.audioKey);
    await runCommand(
      env.FFMPEG_PATH,
      [
        '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
        '-ss', from.toFixed(3), '-i', source.path, '-t', (to - from).toFixed(3),
        '-map', '0:v:0', ...(hasAudio ? ['-map', '0:a:0?'] : []),
        ...encoderArgs(encoder, { quality: 'final' }),
        ...(hasAudio ? ['-c:a', 'aac', '-b:a', '192k'] : []),
        '-movflags', '+faststart',
        sourceOut,
      ],
      { signal, timeoutMs: 30 * 60 * 1000 },
    );

    // The layers above the source, built from the same spec a render uses.
    const spec = await renderingService.buildSpec(clip.id);
    const timeline = removed.length ? outputDuration(clip.end - clip.start, removed) : clip.end - clip.start;
    const media = await renderingService.localFiles(spec);
    cleanups.push(media.cleanup);
    const layers: XmemlLayer[] = [];
    const layerFiles: ZipEntry[] = [];

    // V2: framed, nothing drawn on it and no zoom, which comes as keyframes
    // the editor can move.
    const framedOut = path.join(dir, 'framed.mp4');
    await renderClip({
      inputPath: source.path,
      outputPath: framedOut,
      spec: {
        ...spec, captions: [], overlays: [], watermark: null, music: null, zoom: 1, autoZoom: null,
        // Footage and colour are the picture; what is drawn over it, and the speed, the editor does.
        design: spec.design ? { ...spec.design, layers: [], effects: [], sounds: [], progress: null, speed: 1 } : null,
      },
      mediaPaths: media.paths.mediaPaths,
      sourceWidth: spec.sourceWidth,
      sourceHeight: spec.sourceHeight,
      signal,
    });
    const planned = spec.autoZoom?.keyframes ?? [];
    const zoomKeys = removed.length ? remapZoomKeyframes(planned, removed, (t) => zoomAt({ keyframes: planned }, t)) : planned;
    const animated = zoomKeys.length > 1 && zoomKeys.some((k) => Math.abs(k.z - zoomKeys[0].z) > 0.005);
    const scale = animated
      ? zoomKeys.map((k) => ({ t: k.t, percent: k.z * 100 }))
      : spec.zoom > 1.001
        ? [{ t: 0, percent: spec.zoom * 100 }]
        : undefined;
    layers.push({ name: `${clip.title || 'Clip'} (framed)`, path: `media/${name} - framed.mp4`, durationSec: timeline, scale });
    layerFiles.push({ name: `${name}/media/${name} - framed.mp4`, path: framedOut });

    // V3: the captions as the render draws them, on transparency.
    const shownCues = remapCues(spec.captions, removed);
    if (shownCues.length) {
      const captionsOut = path.join(dir, 'captions.mov');
      await renderCaptionLayer({
        cues: shownCues,
        style: spec.captionStyle,
        aspectRatio: spec.aspectRatio,
        durationSec: timeline,
        fps: spec.fps === 60 ? 60 : 30,
        outputPath: captionsOut,
        signal,
      });
      layers.push({ name: `${clip.title || 'Clip'} (captions)`, path: `media/${name} - captions.mov`, durationSec: timeline });
      layerFiles.push({ name: `${name}/media/${name} - captions.mov`, path: captionsOut });
    }

    const frame = ASPECT_DIMENSIONS[clip.aspectRatio as AspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
    const xml = buildXmeml({
      name: clip.title || 'Clip',
      // Relative to the XML: the editor asks to relink and finds it in media/.
      sourcePath: `media/${mediaName}`,
      sourceDurationSec: to - from,
      sourceWidth: video.width || 1920,
      sourceHeight: video.height || 1080,
      sourceFps: video.fps || 30,
      hasAudio,
      start: clip.start - from,
      end: clip.end - from,
      removed,
      width: frame.width,
      height: frame.height,
      layers,
    });
    const [cues, style] = await Promise.all([captionService.resolveCues(clip.id), captionService.resolveStyle(clip.id)]);

    const entries: ZipEntry[] = [
      { name: `${name}/${name}.xml`, data: xml },
      { name: `${name}/${name}.srt`, data: buildSrt(remapCues(cues, removed), style) },
      { name: `${name}/media/${mediaName}`, path: sourceOut },
      ...layerFiles,
    ];

    const render = await prisma.renderJob.findFirst({
      where: { clipId: clip.id, status: JobStatus.COMPLETED, outputKey: { not: null } },
      orderBy: { finishedAt: 'desc' },
    });
    if (render?.outputKey) {
      const rendered = await storage.toLocalPath(render.outputKey).catch(() => null);
      if (rendered) {
        cleanups.push(rendered.cleanup);
        entries.push({ name: `${name}/media/${name} - render.mp4`, path: rendered.path });
      }
    }

    const zipPath = path.join(dir, 'package.zip');
    await writeZip(zipPath, entries);
    // Remembered so the timeline can come back edited (services/premiere-import).
    // Read again: the build takes minutes and the editor may have saved since.
    const now = await prisma.clip.findUnique({ where: { id: clip.id }, select: { editorState: true } });
    const current = fromJsonOr<EditorState>(now?.editorState, {});
    await prisma.clip.update({
      where: { id: clip.id },
      data: { editorState: toJson({ ...current, premiere: { ...(current.premiere ?? {}), offset: from, exportedAt: new Date().toISOString() } }) },
    });
    return { path: zipPath, filename: `${name}.zip`, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
