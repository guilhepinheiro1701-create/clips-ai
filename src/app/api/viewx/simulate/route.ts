/**
 * POST /api/viewx/simulate {viewsPerDay, days, campaignIds?} — "if I bring N
 * views a day for D days": where each campaign ends, what it pays, and the
 * views a day each paid position needs (lib/viewx/insights.ts).
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { simulateViewx } from '@/viewx/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  viewsPerDay: z.number().min(0).max(1e9),
  days: z.number().min(1).max(365),
  campaignIds: z.array(z.string().max(200)).max(100).optional(),
});

export const POST = route(async ({ req }) => {
  const simulation = await simulateViewx(await parseBody(req, schema));
  if (!simulation) throw errors.notFound('Viewx snapshot');
  return json({ simulation });
});
