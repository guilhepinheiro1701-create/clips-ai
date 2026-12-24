/**
 * Project read models.
 *
 * The dashboard, the project list and the project page all need the same
 * denormalised shape. Defining the Prisma `select` and the mapper together
 * keeps the API responses consistent and avoids over-fetching.
 */
import { inPortuguese } from '@/lib/errors-pt';
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';

export const projectCardSelect = {
  id: true,
  name: true,
  description: true,
  status: true,
  errorMessage: true,
  options: true,
  demoMode: true,
  createdAt: true,
  updatedAt: true,
  brandKitId: true,
  video: {
    select: {
      id: true,
      status: true,
      durationSec: true,
      width: true,
      height: true,
      originalName: true,
      posterKey: true,
      sizeBytes: true,
      source: true,
      errorMessage: true,
    },
  },
  _count: { select: { clips: true } },
  jobs: {
    where: { type: 'VIDEO_PROCESSING' as const },
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: { id: true, status: true, stage: true, progress: true, errorMessage: true },
  },
} satisfies Prisma.ProjectSelect;

export type ProjectCardRow = Prisma.ProjectGetPayload<{ select: typeof projectCardSelect }>;

export function toProjectCard(row: ProjectCardRow) {
  const job = row.jobs[0] ?? null;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    errorMessage: inPortuguese(row.errorMessage),
    options: row.options,
    demoMode: row.demoMode,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    brandKitId: row.brandKitId,
    clipCount: row._count.clips,
    video: row.video
      ? {
          id: row.video.id,
          status: row.video.status,
          durationSec: row.video.durationSec,
          width: row.video.width,
          height: row.video.height,
          originalName: row.video.originalName,
          posterKey: row.video.posterKey,
          sizeBytes: Number(row.video.sizeBytes),
          source: row.video.source,
          errorMessage: inPortuguese(row.video.errorMessage),
        }
      : null,
    job,
  };
}

/** Load a project the user owns, or throw 404 — never leak existence. */
export async function requireOwnedProject(projectId: string, userId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
  });
  if (!project) throw errors.notFound('Project');
  return project;
}

/**
 * Record that the user has changed a clip, so re-running the analysis keeps
 * it. Called from the routes a user drives, not from the services: the
 * pipeline writes through the same services and must not mark its own work.
 */
export async function markEdited(clipId: string): Promise<void> {
  await prisma.clip.update({ where: { id: clipId }, data: { untouched: false } });
}

export async function requireOwnedClip(clipId: string, userId: string) {
  const clip = await prisma.clip.findFirst({
    where: { id: clipId, project: { userId } },
    include: { project: { include: { video: true } } },
  });
  if (!clip) throw errors.notFound('Clip');
  return clip;
}
