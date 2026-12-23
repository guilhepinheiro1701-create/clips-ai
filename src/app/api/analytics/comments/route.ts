/** GET ?ref=&limit=: what viewers wrote under one video. */
import { z } from 'zod';
import { json, parseQuery, route } from '@/lib/api';
import { videoComments } from '@/services/analytics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Query = z.object({ ref: z.string().min(1).max(500), limit: z.coerce.number().int().min(1).max(100).default(50) });

export const GET = route(async ({ req, user }) => {
  const q = parseQuery(req, Query);
  return json(await videoComments(user.id, q.ref, q.limit));
});
