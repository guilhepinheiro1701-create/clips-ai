/** Revisão: the review queue, and putting a clip up for review (Claude does it over MCP). */
import { z } from 'zod';
import { json, parseBody, parseQuery, route } from '@/lib/api';
import { listReview, submitForReview } from '@/social/review';
import { reviewTextsSchema } from './schema';

export const runtime = 'nodejs';

export const GET = route(async ({ req, user }) => {
  const { status } = parseQuery(req, z.object({ status: z.enum(['pending', 'fix_requested', 'approved', 'archived', 'open']).optional() }));
  return json({ items: await listReview(user.id, status) });
});

export const POST = route(async ({ req, user }) => {
  const b = await parseBody(req, z.object({ clipId: z.string().min(1).max(64), texts: reviewTextsSchema.optional(), message: z.string().max(4000).nullish() }));
  return json({ item: await submitForReview(user.id, { clipId: b.clipId, texts: b.texts, message: b.message }) }, { status: 201 });
});
