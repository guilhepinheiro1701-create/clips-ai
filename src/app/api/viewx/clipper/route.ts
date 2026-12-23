/**
 * GET /api/viewx/clipper?name=&days=7 — one clipper against the owner: every
 * campaign they are in, both curves, and when the owner would pass them.
 * PUT {username, follow} — follow or stop following a clipper.
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { followClipper, viewxClipper } from '@/viewx/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ req }) => {
  const q = req.nextUrl.searchParams;
  const days = Math.min(90, Math.max(1, Math.round(Number(q.get('days')) || 7)));
  const found = await viewxClipper((q.get('name') ?? '').slice(0, 100), days);
  if (!found) throw errors.notFound('Clipper');
  return json(found);
});

const schema = z.object({ username: z.string().trim().min(1).max(100), follow: z.boolean() });

export const PUT = route(async ({ req }) => {
  const { username, follow } = await parseBody(req, schema);
  return json({ followed: await followClipper(username, follow) });
});
