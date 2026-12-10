/** One review item: read it, edit its per-platform text, or archive / reopen it. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { getReview, updateReview } from '@/social/review';
import { reviewTextsSchema } from '../schema';

export const runtime = 'nodejs';

export const GET = route<{ id: string }>(async ({ user, params }) => json({ item: await getReview(user.id, params.id) }));

export const PATCH = route<{ id: string }>(async ({ req, user, params }) => {
  const b = await parseBody(req, z.object({ texts: reviewTextsSchema.optional(), status: z.enum(['pending', 'archived']).optional() }));
  return json({ item: await updateReview(user.id, params.id, b) });
});
