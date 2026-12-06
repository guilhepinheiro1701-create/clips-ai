/**
 * A clip for a desktop editor: the timeline as Final Cut Pro 7 XML (imports
 * into Premiere Pro and DaVinci Resolve), its captions as an SRT laid on that
 * same timeline (pauses cut, so the captions line up), or `package`: both plus
 * the media in one ZIP that opens on another computer (services/editor-package).
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { importPremiereEdit, MAX_XML_BYTES } from '@/services/premiere-import';
import { AppError } from '@/lib/errors';
import { env } from '@/lib/env';
import { fromJsonOr } from '@/lib/json';
import { clipRemovals, remapCues } from '@/lib/pauses';
import { buildSrt } from '@/lib/captions/ass';
import { buildXmeml } from '@/lib/xmeml';
import { requireOwnedClip } from '@/services/projects';
import { captionService } from '@/services/caption';
import { buildEditorPackage, safeName } from '@/services/editor-package';
import { getStorage } from '@/storage';
import { ASPECT_DIMENSIONS, type AspectRatio } from '@/types';
import type { EditorState } from '@/lib/editor-state';

export const runtime = 'nodejs';


export const GET = route<{ id: string }>(async ({ req, user, params }) => {
  await requireOwnedClip(params.id, user.id);
  const clip = await prisma.clip.findUniqueOrThrow({ where: { id: params.id }, include: { project: { include: { video: true } } } });
  const video = clip.project.video;
  if (!video?.storageKey) throw new AppError('not_found', 'The source video is missing from storage.');

  const state = fromJsonOr<EditorState>(clip.editorState, {});
  const removed = state.pauses?.enabled ? clipRemovals(state.pauses.ranges ?? [], clip.start, clip.end) : [];
  const asked = new URL(req.url).searchParams.get('format');
  const format = asked === 'srt' ? 'srt' : asked === 'package' ? 'package' : 'xml';
  const name = safeName(clip.title);

  if (format === 'package') {
    const pkg = await buildEditorPackage(clip.id, req.signal);
    const info = await stat(pkg.path);
    const body = Readable.toWeb(createReadStream(pkg.path).on('close', () => void pkg.cleanup())) as ReadableStream;
    return new NextResponse(body, {
      headers: {
        'content-type': 'application/zip',
        'content-length': String(info.size),
        'content-disposition': `attachment; filename="${encodeURIComponent(pkg.filename)}"`,
      },
    });
  }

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

/**
 * The timeline back from the editor: the sequence exported from Premiere Pro
 * as Final Cut Pro XML, as the raw body (services/premiere-import).
 */
export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const length = Number(req.headers.get('content-length') ?? 0);
  if (length > MAX_XML_BYTES) throw errors.validation('This XML is too large to be one clip’s timeline.');
  const xml = await req.text();
  if (!xml.trim()) throw errors.validation('Send the XML exported from Premiere Pro (File > Export > Final Cut Pro XML).');
  if (xml.length > MAX_XML_BYTES) throw errors.validation('This XML is too large to be one clip’s timeline.');
  return json(await importPremiereEdit(params.id, user.id, xml));
});
