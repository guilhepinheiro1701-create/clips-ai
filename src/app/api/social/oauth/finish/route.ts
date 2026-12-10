/**
 * Finish connecting: the owner pastes the address the platform sent the
 * browser to (it does not have to have loaded), and the code in it is
 * exchanged for tokens here, on the server.
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { finishConnect } from '@/social/service';

export const runtime = 'nodejs';

export const POST = route(async ({ req, user }) => {
  const { url } = await parseBody(req, z.object({ url: z.string().trim().min(1).max(4000) }));
  return json({ account: await finishConnect(user.id, url) });
}, { rateLimit: 'api' });
