import { ClipStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { clipSelect, toClipDto } from '@/services/clips';
import { requireOwnedClip } from '@/services/projects';
import { toJsonOrUndefined } from '@/lib/json';

export const runtime = 'nodejs';

export const POST = route<{ id: string }>(async ({ user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);

  const maxIndex = await prisma.clip.aggregate({
    where: { projectId: clip.projectId },
    _max: { index: true },
  });

  const copy = await prisma.clip.create({
    data: {
      projectId: clip.projectId,
      index: (maxIndex._max.index ?? 0) + 1,
      // A copy is a starting point for a variation, so it starts unrendered.
      status: ClipStatus.READY,
      start: clip.start,
      end: clip.end,
      title: `${clip.title} (copy)`.slice(0, 200),
      description: clip.description,
      hook: clip.hook,
      reason: clip.reason,
      transcript: clip.transcript,
      hashtags: clip.hashtags,
      keywords: clip.keywords,
      aspectRatio: clip.aspectRatio,
      reframe: toJsonOrUndefined(clip.reframe),
      captions: toJsonOrUndefined(clip.captions),
      captionStyleId: clip.captionStyleId,
      captionOverrides: toJsonOrUndefined(clip.captionOverrides),
      thumbnailKey: clip.thumbnailKey,
      thumbnailTime: clip.thumbnailTime,
      editorState: toJsonOrUndefined(clip.editorState),
      ...(clip.id
        ? {
            score: {
              create: await prisma.clipScore
                .findUnique({ where: { clipId: clip.id } })
                .then((s) =>
                  s
                    ? {
                        total: s.total,
                        factors: s.factors as object,
                        highlights: s.highlights,
                        weights: s.weights as object,
                        version: s.version,
                      }
                    : { total: 0, factors: {}, highlights: [], weights: {}, version: 'v1' },
                ),
            },
          }
        : {}),
    },
    select: clipSelect,
  });

  return json({ clip: toClipDto(copy) }, { status: 201 });
});
