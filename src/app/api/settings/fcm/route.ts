/** Google's push for the phone app (src/services/fcm.ts): the two Firebase files, the phones, a test. The files go in, never out. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { env } from '@/lib/env';
import { errors } from '@/lib/errors';
import { fcmState, removeFcm, saveFiles, testFcm } from '@/services/fcm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const owner = (user: { role: string }) => {
  if (!env.SINGLE_USER && user.role !== 'ADMIN') throw errors.forbidden('Only the owner can set up the push.');
};
const schema = z.object({ files: z.array(z.string().max(60_000)).min(1).max(2) });

export const GET = route(async ({ user }) => json(await fcmState(user.id)));

export const PUT = route(async ({ req, user }) => {
  owner(user);
  await saveFiles((await parseBody(req, schema)).files);
  return json(await fcmState(user.id));
});

export const DELETE = route(async ({ user }) => {
  owner(user);
  await removeFcm();
  return json(await fcmState(user.id));
});

export const POST = route(async ({ user }) => json({ sent: await testFcm(user.id) }));
