/** The phone app signing up for Google's push: GET how to reach the project, PUT this phone, DELETE it. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { appSide, dropDevice, saveDevice } from '@/services/fcm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const token = z.string().min(20).max(4096);
const device = z.object({
  token,
  key: z.string().refine((k) => Buffer.from(k, 'base64').length === 32, 'The key must be 32 bytes.'),
  name: z.string().trim().max(80).default('Android'),
  kinds: z.array(z.string().max(30)).max(40),
  waitAll: z.boolean(),
});

export const GET = route(async () => json({ config: await appSide() }));

export const PUT = route(async ({ req, user }) => {
  await saveDevice(user.id, await parseBody(req, device));
  return json({ ok: true });
});

export const DELETE = route(async ({ req, user }) => {
  await dropDevice(user.id, (await parseBody(req, z.object({ token }))).token);
  return json({ ok: true });
});
