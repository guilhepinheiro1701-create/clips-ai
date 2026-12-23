/** Copy the scheduled posts of one platform to another (e.g. Instagram → a newly connected Facebook). */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { copyScheduled } from '@/social/service';
import { PLATFORMS } from '@/social/types';

export const runtime = 'nodejs';

const body = z.object({
  from: z.enum(PLATFORMS),
  to: z.enum(PLATFORMS),
  includePublished: z.boolean().optional(),
  dryRun: z.boolean().optional(),
});

export const POST = route(async ({ req, user }) => {
  const b = await parseBody(req, body);
  if (b.from === b.to) throw errors.validation('Pick two different platforms.');
  return json(await copyScheduled(user.id, b));
});
