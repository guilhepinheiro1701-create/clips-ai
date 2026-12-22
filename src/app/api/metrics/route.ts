/**
 * GET /api/metrics?days=30 — views over the last `days` (0 = everything):
 * total, per day, per channel, and the videos with the most views, from Viewx
 * and ClipForge's own posts (src/lib/metrics.ts).
 */
import { json, route } from '@/lib/api';
import { metricsReport } from '@/services/metrics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ req, user }) => {
  const days = Number(req.nextUrl.searchParams.get('days') ?? 30);
  return json({ metrics: await metricsReport(user.id, Number.isFinite(days) && days >= 0 ? days : 30) });
});
