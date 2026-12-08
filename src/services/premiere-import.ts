/**
 * A clip edited in Premiere Pro, brought back.
 *
 * The user opens the package (services/editor-package.ts), cuts the clip the
 * way they want, and exports the sequence as Final Cut Pro XML. Uploading
 * that file here makes the clip match it — new edges, the jump cuts as the
 * clip's cut pauses, the zoom as its zoom plan — so a render from the site is
 * the edit they made. And it is the clearest lesson the pipeline gets: where
 * a person who knows the channel actually started and ended the clip, so it
 * is recorded like a trim and a keep (services/feedback.ts).
 */
import 'server-only';
import { ClipStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { fromJsonOr, toJson } from '@/lib/json';
import { mergeEditorState, type EditorState } from '@/lib/editor-state';
import { clipRemovals, DEFAULT_MIN_PAUSE_SEC } from '@/lib/pauses';
import { editFromTimeline, readXmeml, type PremiereEdit } from '@/lib/xmeml-import';
import { readVodState } from '@/vod/state';
import { sectionAt } from '@/vod/clock';
import { clipSelect, toClipDto } from './clips';
import { feedbackService } from './feedback';
import { HANDLE_SEC } from './editor-package';
import { requireOwnedClip } from './projects';

/** Largest XML accepted: a one-clip sequence is a few hundred KB at most. */
export const MAX_XML_BYTES = 8 * 1024 * 1024;

export async function importPremiereEdit(clipId: string, userId: string, xml: string) {
  const clip = await requireOwnedClip(clipId, userId);
  const state = fromJsonOr<EditorState>(clip.editorState, {});

  let timeline;
  try {
    timeline = readXmeml(xml);
  } catch (err) {
    throw errors.validation(`Could not read this XML: ${(err as Error).message}`);
  }

  // The package's source file starts a little before the clip; an XML that
  // points at the whole source (format=xml) starts at 0.
  // Decided by the source pieces when there are any: a timeline whose source
  // is the whole file (format=xml) may still carry a package's framed layer,
  // and taking the package offset then moved the clip minutes away.
  const sources = timeline.video.filter((v) => !/framed|captions|render/i.test(v.file));
  const fromPackage = sources.length
    ? sources.some((v) => /\s-\ssource\./i.test(v.file))
    : timeline.video.some((v) => /\s-\sframed\./i.test(v.file));
  const offset = fromPackage ? (state.premiere?.offset ?? Math.max(0, clip.start - HANDLE_SEC)) : 0;
  const removedBefore = state.pauses?.enabled ? clipRemovals(state.pauses.ranges ?? [], clip.start, clip.end) : [];

  let edit: PremiereEdit;
  try {
    edit = editFromTimeline(timeline, { offset, original: { start: clip.start, end: clip.end, removed: removedBefore } });
  } catch (err) {
    throw errors.validation((err as Error).message);
  }

  const sourceDuration = clip.project.video?.durationSec ?? Number.POSITIVE_INFINITY;
  const start = Math.max(0, edit.start);
  const end = Math.min(sourceDuration, edit.end);
  if (end - start < 0.5) throw errors.validation('The edited clip is shorter than half a second.');

  const vod = readVodState(clip.project.video?.vod);
  if (vod?.sections.length) {
    const section = sectionAt(vod.sections, clip.start) ?? sectionAt(vod.sections, start);
    if (section && (start < section.start - 0.05 || end > section.end + 0.05)) {
      throw errors.validation(
        `The edit reaches past the part of the stream that was downloaded around this clip (${section.start.toFixed(1)}–${section.end.toFixed(1)}s).`,
      );
    }
  }

  const timingChanged = Math.abs(start - clip.start) > 0.01 || Math.abs(end - clip.end) > 0.01;
  // The cuts replace the clip's pauses: they are the user's, word for word.
  let next = mergeEditorState(
    state,
    {
      pauses: {
        enabled: edit.removed.length > 0,
        minPauseSec: state.pauses?.minPauseSec ?? DEFAULT_MIN_PAUSE_SEC,
        ranges: edit.removed,
      },
    },
    timingChanged ? { oldStart: clip.start, newStart: start, newEnd: end } : undefined,
  );
  if (edit.zoom) {
    const flat = edit.zoom.every((k) => Math.abs(k.z - 1) < 0.01);
    next = flat
      ? { ...next, autoZoomOff: true }
      : { ...next, autoZoom: { keyframes: edit.zoom, punches: [] }, autoZoomOff: false, zoom: 1 };
  }
  next.premiere = { ...(state.premiere ?? { offset, exportedAt: new Date().toISOString() }), importedAt: new Date().toISOString(), pieces: edit.pieces };

  // What the user did is what the pipeline learns from.
  if (timingChanged) await feedbackService.trimmed(clip, { start, end });
  await feedbackService.kept(clip);

  const updated = await prisma.clip.update({
    where: { id: clip.id },
    data: {
      start,
      end,
      untouched: false,
      editorState: toJson(next),
      ...(clip.status === ClipStatus.RENDERED ? { status: ClipStatus.READY } : {}),
      ...(timingChanged ? { captions: Prisma.JsonNull } : {}),
      errorMessage: null,
    },
    select: clipSelect,
  });

  return {
    clip: toClipDto(updated),
    summary: {
      start,
      end,
      durationSec: edit.durationSec,
      cuts: edit.removed.length,
      zoomKeys: edit.zoom?.length ?? 0,
      movedStart: Math.round((start - clip.start) * 100) / 100,
      movedEnd: Math.round((end - clip.end) * 100) / 100,
    },
  };
}
