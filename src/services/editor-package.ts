/**
 * A clip packed for a desktop editor (Premiere Pro, DaVinci Resolve): one ZIP
 * that works on another computer.
 *
 *   <name>.xml        the timeline (Final Cut Pro 7 XML), pointing at media/
 *   <name>.srt        its captions, pauses cut like the timeline
 *   media/<name> - source.mp4   only the clip's stretch of the source, with
 *                     a little room either side for trimming in the editor
 *   media/<name> - render.mp4   the finished clip, when one was rendered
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
import { fromJsonOr } from '@/lib/json';
import { clipRemovals, remapCues } from '@/lib/pauses';
import { buildSrt } from '@/lib/captions/ass';
import { buildXmeml } from '@/lib/xmeml';
import { writeZip, type ZipEntry } from '@/lib/zip';
import { getStorage } from '@/storage';
import { encoderArgs, pickEncoder } from '@/video/encoder';
import { runCommand } from '@/video/process';
import { ASPECT_DIMENSIONS, type AspectRatio } from '@/types';
import type { EditorState } from '@/lib/editor-state';
import { captionService } from './caption';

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
    });
    const [cues, style] = await Promise.all([captionService.resolveCues(clip.id), captionService.resolveStyle(clip.id)]);

    const entries: ZipEntry[] = [
      { name: `${name}/${name}.xml`, data: xml },
      { name: `${name}/${name}.srt`, data: buildSrt(remapCues(cues, removed), style) },
      { name: `${name}/media/${mediaName}`, path: sourceOut },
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
    return { path: zipPath, filename: `${name}.zip`, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
