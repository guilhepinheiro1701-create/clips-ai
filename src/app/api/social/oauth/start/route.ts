/** Start connecting an account: the platform's sign-in address to open. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { startConnect } from '@/social/service';
import { PLATFORMS } from '@/social/types';

export const runtime = 'nodejs';

export const POST = route(async ({ req, user }) => {
  const { platform, metrics, fan } = await parseBody(req, z.object({ platform: z.enum(PLATFORMS), metrics: z.boolean().optional(), fan: z.union([z.boolean(), z.string().min(1).max(200)]).optional() }));
  return json(await startConnect(user.id, platform, metrics, fan));
});
