/**
 * GET /api/metrics?days=30 — views over the last `days` (0 = everything):
 * total, per day, per channel, and the videos with the most views, from Viewx
 * and ClipForge's own posts (src/lib/metrics.ts).
 *
 * `live=1` is an open panel asking every second: the sources are then read more
 * often. `stamp` is the one of the last answer: `metrics` is null when it still holds.
 */
import { json, route } from '@/lib/api';
import { metricsNow, watch, youtubeReadAt } from '@/services/metrics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ req, user }) => {
  const q = req.nextUrl.searchParams;
  const days = Number(q.get('days') ?? 30);
  if (q.get('live') === '1') watch(user.id);
  const answer = await metricsNow(user.id, Number.isFinite(days) && days >= 0 ? days : 30, q.get('stamp') ?? undefined);
  return json({ ...answer, youtubeAt: youtubeReadAt(user.id) });
});
