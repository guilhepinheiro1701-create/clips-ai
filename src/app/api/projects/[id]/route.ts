import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { updateProjectSchema } from '@/lib/validation';
import { DURATION_PRESETS, type ProcessingOptions } from '@/types';
import { normalizeWeights } from '@/ai/scoring';
import { fromJsonOr, toJson } from '@/lib/json';
import { getStorage, storageKeys } from '@/storage';
import { projectCardSelect, requireOwnedProject, toProjectCard } from '@/services/projects';
import { clipSelect, toClipDto } from '@/services/clips';
import { usageService } from '@/services/usage';
import { errors } from '@/lib/errors';
import { JobStatus } from '@prisma/client';
import { parseStoredBrief } from '@/ai/brief';
import { readVodState } from '@/vod/state';
import { toStreamDto } from '@/vod/dto';
import { toVodTime } from '@/vod/clock';
import { MOMENT_KINDS } from '@/ai/moment-kinds';
import { KIND_WORDS, languageWord, reasonWord } from '@/lib/words';

export const runtime = 'nodejs';

export const GET = route<{ id: string }>(async ({ user, params }) => {
  await requireOwnedProject(params.id, user.id);

  const [project, clips, transcript, vod] = await Promise.all([
    prisma.project.findUniqueOrThrow({ where: { id: params.id }, select: projectCardSelect }),
    prisma.clip.findMany({
      where: { projectId: params.id },
      orderBy: [{ index: 'asc' }],
      select: clipSelect,
    }),
    prisma.transcript.findFirst({
      where: { video: { projectId: params.id } },
      select: {
        id: true,
        language: true,
        provider: true,
        model: true,
        confidence: true,
        durationSec: true,
        speakers: { select: { key: true, label: true, color: true, totalSpeakingSec: true } },
        _count: { select: { segments: true } },
      },
    }),
    prisma.video.findUnique({ where: { projectId: params.id }, select: { vod: true, brief: true } }),
  ]);
  const vodState = readVodState(vod?.vod);
  const stream = vodState ? toStreamDto(vodState) : null;

  return json({
    project: toProjectCard(project),
    clips: clips.map(toClipDto),
    transcript: transcript && { ...transcript, languageLabel: languageWord(transcript.language) },
    stream: stream && {
      ...stream,
      moments: stream.moments.map((m) => ({ ...m, why: m.reasons.map(reasonWord) })),
      /** Where each clip sits in the broadcast, numbered in ranking order. */
      clips: clips.flatMap((c, i) => {
        const vodStart = toVodTime(stream.sections, c.start);
        if (vodStart === null) return [];
        return [{ id: c.id, index: i + 1, title: c.title, vodStart, vodEnd: toVodTime(stream.sections, c.end) ?? vodStart + (c.end - c.start) }];
      }),
    },
    brief: parseStoredBrief(vod?.brief),
    /** The kinds of moment the AI looks for, in the owner's words, for clients without this app's code. */
    kinds: MOMENT_KINDS.map((key) => ({ key, ...KIND_WORDS[key] })),
  });
});

export const PATCH = route<{ id: string }>(async ({ req, user, params }) => {
  const project = await requireOwnedProject(params.id, user.id);
  const body = await parseBody(req, updateProjectSchema);

  let options: ProcessingOptions | undefined;
  if (body.options) {
    const current = fromJsonOr<ProcessingOptions>(project.options, {} as ProcessingOptions);
    const merged = { ...current, ...body.options };
    const preset = DURATION_PRESETS[merged.durationPreset as keyof typeof DURATION_PRESETS];
    options = {
      ...merged,
      minDurationSec: preset?.min ?? merged.minDurationSec,
      maxDurationSec: preset?.max ?? merged.maxDurationSec,
      weights: normalizeWeights(merged.weights),
    } as ProcessingOptions;
  }

  if (body.brandKitId) {
    const kit = await prisma.brandKit.findFirst({
      where: { id: body.brandKitId, userId: user.id },
      select: { id: true },
    });
    if (!kit) throw errors.notFound('Brand kit');
  }

  const updated = await prisma.project.update({
    where: { id: params.id },
    data: {
      name: body.name,
      description: body.description,
      brandKitId: body.brandKitId,
      ...(options ? { options: toJson(options) } : {}),
    },
    select: projectCardSelect,
  });

  return json({ project: toProjectCard(updated) });
});

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  await requireOwnedProject(params.id, user.id);

  // Refuse to delete under a running job: the worker would keep writing rows
  // that no longer have a parent, and ffmpeg would keep burning CPU.
  const activeJob = await prisma.job.findFirst({
    where: { projectId: params.id, status: { in: [JobStatus.PENDING, JobStatus.RUNNING] } },
    select: { id: true },
  });
  if (activeJob) {
    throw errors.conflict('This project is still processing. Cancel the job before deleting it.');
  }

  const activeRender = await prisma.renderJob.findFirst({
    where: { clip: { projectId: params.id }, status: { in: [JobStatus.PENDING, JobStatus.RUNNING] } },
    select: { id: true },
  });
  if (activeRender) {
    throw errors.conflict('A clip from this project is still rendering. Cancel it before deleting.');
  }

  // Storage first: an orphaned database row is recoverable, an orphaned 2 GB
  // video file is not discoverable.
  await getStorage()
    .deletePrefix(storageKeys.projectPrefix(user.id, params.id))
    .catch(() => 0);

  await prisma.project.delete({ where: { id: params.id } });
  await usageService.refreshStorage(user.id).catch(() => 0);

  return json({ ok: true });
});
