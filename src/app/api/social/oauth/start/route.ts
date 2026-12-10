/** Start connecting an account: the platform's sign-in address to open. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { startConnect } from '@/social/service';
import { PLATFORMS } from '@/social/types';

export const runtime = 'nodejs';

export const POST = route(async ({ req, user }) => {
  const { platform } = await parseBody(req, z.object({ platform: z.enum(PLATFORMS) }));
  return json(await startConnect(user.id, platform));
});
