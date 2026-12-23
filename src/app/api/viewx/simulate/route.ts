/**
 * POST /api/viewx/simulate {viewsPerDay, days, campaignIds?} — "if I bring N
 * views a day for D days": where each campaign ends, what it pays, and the
 * views a day each paid position needs (lib/viewx/insights.ts), and the split of
 * the same views that pays the most (lib/viewx/clippers.ts).
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { simulateViewx, viewxBestSplit } from '@/viewx/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  viewsPerDay: z.number().min(0).max(1e9),
  days: z.number().min(1).max(365),
  campaignIds: z.array(z.string().max(200)).max(100).optional(),
});

export const POST = route(async ({ req }) => {
  const body = await parseBody(req, schema);
  const [simulation, split] = await Promise.all([simulateViewx(body), viewxBestSplit(body.viewsPerDay, body.campaignIds)]);
  if (!simulation) throw errors.notFound('Viewx snapshot');
  return json({ simulation, split });
});
