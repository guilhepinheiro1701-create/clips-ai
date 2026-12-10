/**
 * The developer app (client id, secret, redirect URI) for one platform.
 * Server-wide, so only the owner of a single-user install or an admin may
 * change it. The secret goes in, never out.
 */
import { z } from 'zod';
import { env } from '@/lib/env';
import { errors } from '@/lib/errors';
import { json, parseBody, route } from '@/lib/api';
import { configView, saveConfig } from '@/social/service';
import { PLATFORMS } from '@/social/types';

export const runtime = 'nodejs';

const body = z.object({
  platform: z.enum(PLATFORMS),
  clientId: z.string().trim().max(300).optional(),
  /** A new secret; '' removes the saved one; omitted keeps it. */
  clientSecret: z.string().trim().max(500).optional(),
  /** '' goes back to the default loopback address. */
  redirectUri: z.string().trim().max(500).optional(),
});

export const PATCH = route(async ({ req, user }) => {
  if (!env.SINGLE_USER && user.role !== 'ADMIN') throw errors.forbidden('Only the owner can set up the posting apps.');
  const { platform, ...change } = await parseBody(req, body);
  await saveConfig(platform, change);
  return json({ platform, config: await configView(platform) });
});
