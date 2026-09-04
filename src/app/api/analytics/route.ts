/**
 * Analytics.
 *
 * Every number here is computed from real rows. When there is nothing to
 * report, the response says so explicitly (`hasData: false`) so the UI can show
 * an empty state instead of a chart of zeroes pretending to be data.
 */
import { ClipStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { usageService, currentPeriod } from '@/services/usage';
import { planLimits } from '@/lib/auth';

export const runtime = 'nodejs';

export const GET = route(async ({ user }) => {
  const [history, clipAgg, scoreAgg, clipsByStatus, exportCount, projectCount, topClips, durationAgg] =
    await Promise.all([
      usageService.history(user.id, 6),
      prisma.clip.aggregate({
        where: { project: { userId: user.id } },
        _count: { _all: true },
      }),
      prisma.clipScore.aggregate({
        where: { clip: { project: { userId: user.id } } },
        _avg: { total: true },
        _max: { total: true },
        _count: { _all: true },
      }),
      prisma.clip.groupBy({
        by: ['status'],
        where: { project: { userId: user.id } },
        _count: { _all: true },
      }),
      prisma.export.count({ where: { userId: user.id } }),
      prisma.project.count({ where: { userId: user.id } }),
      prisma.clip.findMany({
        where: { project: { userId: user.id }, score: { isNot: null } },
        orderBy: { score: { total: 'desc' } },
        take: 5,
        select: {
          id: true,
          title: true,
          projectId: true,
          thumbnailKey: true,
          start: true,
          end: true,
          score: { select: { total: true, highlights: true } },
          project: { select: { name: true } },
        },
      }),
      prisma.video.aggregate({
        where: { project: { userId: user.id } },
        _sum: { durationSec: true },
      }),
    ]);

  const usage = await usageService.forPeriod(user.id);
  const limits = planLimits(user.plan);

  const totalClips = clipAgg._count._all;
  const hasData = totalClips > 0 || projectCount > 0;

  // Clip length distribution, computed rather than invented.
  const durations = await prisma.clip.findMany({
    where: { project: { userId: user.id } },
    select: { start: true, end: true },
  });
  const buckets = [
    { label: '<15s', min: 0, max: 15, count: 0 },
    { label: '15–30s', min: 15, max: 30, count: 0 },
    { label: '30–60s', min: 30, max: 60, count: 0 },
    { label: '60–90s', min: 60, max: 90, count: 0 },
    { label: '>90s', min: 90, max: Infinity, count: 0 },
  ];
  let totalClipSeconds = 0;
  for (const d of durations) {
    const len = Math.max(0, d.end - d.start);
    totalClipSeconds += len;
    const bucket = buckets.find((b) => len >= b.min && len < b.max);
    if (bucket) bucket.count++;
  }

  return json({
    hasData,
    summary: {
      projects: projectCount,
      clips: totalClips,
      rendered: clipsByStatus.find((c) => c.status === ClipStatus.RENDERED)?._count._all ?? 0,
      exports: exportCount,
      averageScore: scoreAgg._avg.total ? Math.round(scoreAgg._avg.total * 10) / 10 : null,
      bestScore: scoreAgg._max.total ? Math.round(scoreAgg._max.total * 10) / 10 : null,
      scoredClips: scoreAgg._count._all,
      sourceMinutes: Math.round(((durationAgg._sum.durationSec ?? 0) / 60) * 10) / 10,
      clipMinutes: Math.round((totalClipSeconds / 60) * 10) / 10,
    },
    monthly: {
      period: currentPeriod(),
      videosProcessed: usage?.videosProcessed ?? 0,
      videoLimit: limits.maxVideosPerMonth,
      clipsGenerated: usage?.clipsGenerated ?? 0,
      clipsExported: usage?.clipsExported ?? 0,
      minutesProcessed: usage?.minutesProcessed ?? 0,
      renderSeconds: usage?.renderSeconds ?? 0,
      storageBytes: Number(usage?.storageBytes ?? 0),
      storageLimitBytes: limits.maxStorageBytes,
    },
    history: history
      .map((h) => ({
        period: h.period,
        videosProcessed: h.videosProcessed,
        clipsGenerated: h.clipsGenerated,
        clipsExported: h.clipsExported,
        minutesProcessed: h.minutesProcessed,
      }))
      .reverse(),
    durationBuckets: buckets.map(({ label, count }) => ({ label, count })),
    clipsByStatus: clipsByStatus.map((c) => ({ status: c.status, count: c._count._all })),
    topClips,
  });
});
