/** Claude (over MCP) marks notes resolved after fixing; with none left open, the item returns to the owner. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { resolveNotes } from '@/social/review';

export const runtime = 'nodejs';

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const b = await parseBody(req, z.object({ noteIds: z.array(z.string().min(1).max(64)).max(100).optional(), resolution: z.string().min(1).max(2000), message: z.string().max(4000).nullish() }));
  return json({ item: await resolveNotes(user.id, params.id, b) });
});
