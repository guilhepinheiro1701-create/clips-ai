/**
 * Everything the dashboard needs, in one round trip.
 */
import { ClipStatus, JobStatus, ProjectStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { projectCardSelect, toProjectCard } from '@/services/projects';
import { usageService, currentPeriod } from '@/services/usage';
import { planLimits } from '@/lib/auth';
import { getCapabilities } from '@/ai/registry';

export const runtime = 'nodejs';

export const GET = route(async ({ user }) => {
  const [recentProjects, counts, clipCount, renderedCount, usage, activeJobs, capabilities] =
    await Promise.all([
      prisma.project.findMany({
        where: { userId: user.id },
        orderBy: { updatedAt: 'desc' },
        take: 6,
        select: projectCardSelect,
      }),
      prisma.project.groupBy({
        by: ['status'],
        where: { userId: user.id },
        _count: { _all: true },
      }),
      prisma.clip.count({ where: { project: { userId: user.id } } }),
      prisma.clip.count({ where: { project: { userId: user.id }, status: ClipStatus.RENDERED } }),
      usageService.forPeriod(user.id),
      prisma.job.findMany({
        where: {
          project: { userId: user.id },
          status: { in: [JobStatus.PENDING, JobStatus.RUNNING] },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: {
          id: true,
          projectId: true,
          status: true,
          stage: true,
          progress: true,
          project: { select: { name: true } },
        },
      }),
      getCapabilities(),
    ]);

  const byStatus = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
  const storageBytes = Number(usage?.storageBytes ?? 0);
  const limits = planLimits(user.plan);

  return json({
    stats: {
      projects: counts.reduce((sum, c) => sum + c._count._all, 0),
      processing: byStatus[ProjectStatus.PROCESSING] ?? 0,
      ready: byStatus[ProjectStatus.READY] ?? 0,
      failed: byStatus[ProjectStatus.FAILED] ?? 0,
      clips: clipCount,
      rendered: renderedCount,
      storageBytes,
      storageLimitBytes: limits.maxStorageBytes,
      videosThisMonth: usage?.videosProcessed ?? 0,
      videoLimit: limits.maxVideosPerMonth,
      minutesProcessed: usage?.minutesProcessed ?? 0,
      period: currentPeriod(),
    },
    recentProjects: recentProjects.map(toProjectCard),
    activeJobs,
    capabilities,
  });
});
