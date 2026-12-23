/** A link that accepts one upload without a session, for an hour or two: see /api/mcp/upload/[token]. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { uploadToken } from '@/services/media';

export const runtime = 'nodejs';

const schema = z.object({
  name: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional(),
  tags: z.array(z.string().max(40)).max(10).optional(),
  project: z.boolean().optional(),
});

export const POST = route(async ({ req, user }) => {
  const body = await parseBody(req, schema);
  const expires = Date.now() + 2 * 3600 * 1000;
  return json({ path: `/api/mcp/upload/${uploadToken({ ...body, userId: user.id, expires })}`, expiresAt: new Date(expires).toISOString() });
});
