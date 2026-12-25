import { ClipStatus, JobStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { readVodState } from '@/vod/state';
import { sectionAt } from '@/vod/clock';
import { json, parseBody, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { updateClipSchema } from '@/lib/validation';
import { clipSelect, toClipDto } from '@/services/clips';
import { requireOwnedClip } from '@/services/projects';
import { fromJsonOr, toJson } from '@/lib/json';
import { mergeEditorState, type EditorState } from '@/lib/editor-state';
import { getStorage, storageKeys } from '@/storage';
import { usageService } from '@/services/usage';
import { feedbackService } from '@/services/feedback';
import { wordsOfRange } from '@/services/clip-words';
import { Prisma } from '@prisma/client';

export const runtime = 'nodejs';

export const GET = route<{ id: string }>(async ({ user, params }) => {
  const clip = await prisma.clip.findFirst({
    where: { id: params.id, project: { userId: user.id } },
    select: clipSelect,
  });
  if (!clip) throw errors.notFound('Clip');
  return json({ clip: toClipDto(clip) });
});

export const PATCH = route<{ id: string }>(async ({ req, user, params }) => {
  const existing = await requireOwnedClip(params.id, user.id);
  const body = await parseBody(req, updateClipSchema);

  // Trim edits must stay inside the source video and keep a positive length.
  const start = body.start ?? existing.start;
  const end = body.end ?? existing.end;
  const sourceDuration = existing.project.video?.durationSec ?? Number.POSITIVE_INFINITY;

  if (end <= start) {
    throw errors.validation('The clip end must come after its start.');
  }
  if (end - start < 0.5) {
    throw errors.validation('A clip must be at least half a second long.');
  }
  if (start < 0 || end > sourceDuration + 0.05) {
    throw errors.validation(
      `The clip must stay inside the source video (0–${sourceDuration.toFixed(1)}s).`,
    );
  }

  // A clip cut from a stream VOD lives in one downloaded section; past its
  // edge the joined source jumps to another part of the broadcast.
  const vod = readVodState(existing.project.video?.vod);
  if (vod?.sections.length && (start !== existing.start || end !== existing.end)) {
    const section = sectionAt(vod.sections, existing.start) ?? sectionAt(vod.sections, start);
    if (section && (start < section.start - 0.05 || end > section.end + 0.05)) {
      throw errors.validation(
        `This clip can only use the part of the stream that was downloaded around it (${section.start.toFixed(1)}–${section.end.toFixed(1)}s).`,
      );
    }
  }

  const timingChanged = start !== existing.start || end !== existing.end;
  // How far users move the pipeline's edges is learned from (services/feedback).
  if (timingChanged) await feedbackService.trimmed(existing, { start, end });

  const words = timingChanged ? await wordsOfRange(existing.project.video?.id, start, end) : null;

  // Only the star changed: not an edit, so the clip stays "untouched" for
  // the learning that compares the pipeline's picks with what was kept.
  const onlyFavorite = body.favorite !== undefined && Object.keys(body).length === 1;

  // The star and the words posted with the clip are not in the picture: its render still matches.
  const outside = ['favorite', 'title', 'description', 'hook', 'hashtags', 'keywords', 'selected', 'thumbnailTime'];
  const sameVideo = Object.keys(body).every((k) => outside.includes(k));

  const updated = await prisma.clip.update({
    where: { id: params.id },
    data: {
      ...(onlyFavorite ? {} : { untouched: false }),
      ...(body.favorite !== undefined ? { favoritedAt: body.favorite ? existing.favoritedAt ?? new Date() : null } : {}),
      title: body.title,
      description: body.description,
      hook: body.hook ?? words?.hook,
      transcript: words?.transcript,
      start,
      end,
      aspectRatio: body.aspectRatio,
      hashtags: body.hashtags,
      keywords: body.keywords,
      thumbnailTime: body.thumbnailTime,
      selected: body.selected,
      ...(body.captions !== undefined ? { captions: toJson(body.captions) } : {}),
      ...(body.captionOverrides !== undefined
        ? { captionOverrides: body.captionOverrides === null ? Prisma.JsonNull : toJson(body.captionOverrides) }
        : {}),
      ...(body.reframe !== undefined
        ? { reframe: body.reframe === null ? Prisma.JsonNull : toJson(body.reframe) }
        : {}),
      // Merged, not replaced: the editor does not send the fields the pipeline
      // owns, and a replace would delete them. A trim also moves the zoom plan.
      ...(body.editorState !== undefined || timingChanged
        ? {
            editorState: toJson(
              mergeEditorState(
                fromJsonOr<EditorState>(existing.editorState, {}),
                body.editorState,
                timingChanged ? { oldStart: existing.start, newStart: start, newEnd: end } : undefined,
              ),
            ),
          }
        : {}),
      // Any other edit invalidates a completed render: the file no longer matches.
      ...(!sameVideo && existing.status === ClipStatus.RENDERED ? { status: ClipStatus.READY } : {}),
      // Re-deriving captions after a trim is handled by clearing manual cues.
      ...(timingChanged && body.captions === undefined ? { captions: Prisma.JsonNull } : {}),
      errorMessage: null,
    },
    select: clipSelect,
  });

  return json({ clip: toClipDto(updated) });
});

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);

  const rendering = await prisma.renderJob.findFirst({
    where: { clipId: clip.id, status: { in: [JobStatus.PENDING, JobStatus.RUNNING] } },
    select: { id: true },
  });
  if (rendering) {
    throw errors.conflict('This clip is rendering. Cancel the render before deleting it.');
  }

  // A clip's rendered files live under `renders/{renderJobId}/`, not under the
  // clip's own prefix. Deleting the row cascades those RenderJob and Export
  // rows away, so unless they are removed here the rendered videos — the
  // largest artefacts the app produces — stay on disk forever, still counted
  // against the user's quota, with nothing left that references them.
  const renders = await prisma.renderJob.findMany({
    where: { clipId: clip.id },
    select: { id: true },
  });

  const storage = getStorage();
  await Promise.all([
    storage.deletePrefix(storageKeys.clipPrefix(user.id, clip.projectId, clip.id)).catch(() => 0),
    ...renders.map((render) =>
      storage.deletePrefix(storageKeys.renderPrefix(user.id, clip.projectId, render.id)).catch(() => 0),
    ),
  ]);

  await feedbackService.rejected(clip);
  await prisma.clip.delete({ where: { id: clip.id } });

  // Storage is now authoritative again; refresh the meter off the request path.
  void usageService.refreshStorage(user.id).catch(() => 0);

  return json({ ok: true });
});
