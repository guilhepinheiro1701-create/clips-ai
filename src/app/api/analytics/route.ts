/**
 * Analytics.
 *
 * Every number here is computed from real rows. When there is nothing to
 * report, the response says so explicitly (`hasData: false`) so the UI can show
 * an empty state instead of a chart of zeroes pretending to be data.
 */
import { ClipStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { usageService, currentPeriod } from '@/services/usage';
import { computeScoreboard } from '@/ai/scoreboard';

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

  const totalClips = clipAgg._count._all;
  const hasData = totalClips > 0 || projectCount > 0;

  // Clip length distribution, bucketed in SQL.
  //
  // Loading every clip row to count them in JavaScript would grow without
  // bound as an account accumulates clips; the database can do this in one
  // pass and return five rows.
  const bucketRows = await prisma.$queryRaw<Array<{ bucket: string; count: bigint; total: number | null }>>(
    Prisma.sql`
      SELECT
        CASE
          WHEN ("end" - "start") < 15 THEN '<15s'
          WHEN ("end" - "start") < 30 THEN '15–30s'
          WHEN ("end" - "start") < 60 THEN '30–60s'
          WHEN ("end" - "start") < 90 THEN '60–90s'
          ELSE '>90s'
        END AS bucket,
        COUNT(*)::bigint AS count,
        SUM(GREATEST("end" - "start", 0)) AS total
      FROM "Clip" c
      JOIN "Project" p ON p."id" = c."projectId"
      WHERE p."userId" = ${user.id}
      GROUP BY 1
    `,
  );

  const counts = new Map(bucketRows.map((r) => [r.bucket, Number(r.count)]));
  const buckets = ['<15s', '15–30s', '30–60s', '60–90s', '>90s'].map((label) => ({
    label,
    count: counts.get(label) ?? 0,
  }));
  const totalClipSeconds = bucketRows.reduce((sum, r) => sum + (r.total ?? 0), 0);

  // Clips created per day this calendar year, for the activity calendar.
  // Grouped in SQL for the same reason as the buckets above, and by UTC day
  // because that is how the calendar keys its cells.
  const yearStart = new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
  const dayRows = await prisma.$queryRaw<Array<{ day: string; count: bigint }>>(
    Prisma.sql`
      SELECT to_char(c."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, COUNT(*)::bigint AS count
      FROM "Clip" c
      JOIN "Project" p ON p."id" = c."projectId"
      WHERE p."userId" = ${user.id} AND c."createdAt" >= ${yearStart}
      GROUP BY 1
    `,
  );
  const busiest = dayRows.reduce((max, r) => Math.max(max, Number(r.count)), 0);
  const activity = dayRows.map((r) => {
    const count = Number(r.count);
    // Four shades, relative to this account's busiest day.
    return { date: r.day, count, level: busiest ? Math.max(1, Math.ceil((count / busiest) * 4)) : 0 };
  });

  // How good the suggestions are, from what was kept, deleted and trimmed.
  const feedback = await prisma.clipFeedback.findMany({
    where: { userId: user.id },
    select: { kind: true, family: true, rank: true, startDelta: true, endDelta: true, createdAt: true },
  });

  return json({
    hasData,
    quality: computeScoreboard(feedback),
    activity: { year: yearStart.getUTCFullYear(), days: activity },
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
      clipsGenerated: usage?.clipsGenerated ?? 0,
      clipsExported: usage?.clipsExported ?? 0,
      minutesProcessed: usage?.minutesProcessed ?? 0,
      renderSeconds: usage?.renderSeconds ?? 0,
      storageBytes: Number(usage?.storageBytes ?? 0),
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
    durationBuckets: buckets,
    clipsByStatus: clipsByStatus.map((c) => ({ status: c.status, count: c._count._all })),
    topClips,
  });
});
