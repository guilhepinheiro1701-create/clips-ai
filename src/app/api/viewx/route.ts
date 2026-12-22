/**
 * GET /api/viewx?days=30&cost=0&gain=7 — the Viewx report: the latest
 * snapshot (campaigns, leaderboards, the owner's account), its forecast for
 * the next `days` (1-365) with `cost` BRL a month taken off as profit, the
 * insights (views gained over the last `gain` days, join/stay/leave advice,
 * averages, goals with progress) and the sync status.
 */
import { json, route } from '@/lib/api';
import { viewxReport } from '@/viewx/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ req }) => {
  const q = req.nextUrl.searchParams;
  const days = Number(q.get('days') ?? 30);
  const cost = Number(q.get('cost') ?? 0);
  const gain = Number(q.get('gain') ?? 7);
  return json(
    await viewxReport({
      horizonDays: Number.isFinite(days) ? days : 30,
      monthlyCost: Number.isFinite(cost) ? cost : 0,
      gainDays: Number.isFinite(gain) ? gain : 7,
    }),
  );
});
