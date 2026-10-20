/**
 * A clip for a desktop editor: the timeline as Final Cut Pro 7 XML (imports
 * into Premiere Pro and DaVinci Resolve), or its captions as an SRT laid on
 * that same timeline (pauses cut, so the captions line up).
 */
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { route } from '@/lib/api';
import { AppError } from '@/lib/errors';
import { env } from '@/lib/env';
import { fromJsonOr } from '@/lib/json';
import { clipRemovals, remapCues } from '@/lib/pauses';
import { buildSrt } from '@/lib/captions/ass';
import { buildXmeml } from '@/lib/xmeml';
import { requireOwnedClip } from '@/services/projects';
import { captionService } from '@/services/caption';
import { getStorage } from '@/storage';
import { ASPECT_DIMENSIONS, type AspectRatio } from '@/types';
import type { EditorState } from '@/lib/editor-state';

export const runtime = 'nodejs';

const safeName = (s: string) => s.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 80) || 'clip';

export const GET = route<{ id: string }>(async ({ req, user, params }) => {
  await requireOwnedClip(params.id, user.id);
  const clip = await prisma.clip.findUniqueOrThrow({ where: { id: params.id }, include: { project: { include: { video: true } } } });
  const video = clip.project.video;
  if (!video?.storageKey) throw new AppError('not_found', 'The source video is missing from storage.');

  const state = fromJsonOr<EditorState>(clip.editorState, {});
  const removed = state.pauses?.enabled ? clipRemovals(state.pauses.ranges ?? [], clip.start, clip.end) : [];
  const format = new URL(req.url).searchParams.get('format') === 'srt' ? 'srt' : 'xml';
  const name = safeName(clip.title);

  if (format === 'srt') {
    const [cues, style] = await Promise.all([captionService.resolveCues(clip.id), captionService.resolveStyle(clip.id)]);
    return new NextResponse(buildSrt(remapCues(cues, removed), style), {
      headers: {
        'content-type': 'application/x-subrip; charset=utf-8',
        'content-disposition': `attachment; filename="${encodeURIComponent(name)}.srt"`,
      },
    });
  }

  // With local storage the file is already on this disk: point the editor at
  // it. With S3 only the name can be given; the editor asks to relink it.
  const sourcePath =
    env.STORAGE_DRIVER === 'local'
      ? (await getStorage().toLocalPath(video.storageKey)).path
      : video.originalName || video.storageKey.split('/').pop() || 'source.mp4';
  const frame = ASPECT_DIMENSIONS[clip.aspectRatio as AspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
  const xml = buildXmeml({
    name: clip.title || 'Clip',
    sourcePath,
    sourceDurationSec: video.durationSec,
    sourceWidth: video.width || 1920,
    sourceHeight: video.height || 1080,
    sourceFps: video.fps || 30,
    hasAudio: Boolean(video.audioCodec ?? video.audioKey),
    start: clip.start,
    end: clip.end,
    removed,
    width: frame.width,
    height: frame.height,
  });
  return new NextResponse(xml, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'content-disposition': `attachment; filename="${encodeURIComponent(name)}.xml"`,
    },
  });
});
