/**
 * GET/PUT /api/viewx/goals — the owner's Viewx goals: BRL a month, views a
 * day, and a target position per campaign. Progress comes with GET /api/viewx.
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { setViewxGoals, viewxGoals } from '@/viewx/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  monthlyEarnings: z.number().min(0).max(1e9).nullable().optional(),
  dailyViews: z.number().min(0).max(1e10).nullable().optional(),
  positions: z.record(z.string().max(200), z.number().int().min(1).max(10_000)).optional(),
});

export const GET = route(async () => json({ goals: await viewxGoals() }));

export const PUT = route(async ({ req }) => json({ goals: await setViewxGoals(await parseBody(req, schema)) }));
