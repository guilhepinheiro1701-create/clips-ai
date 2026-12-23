/** The routine Lumi starts when the owner sends Claude a request: GET its state, PUT {url, token}, DELETE. The token never comes back. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { removeRoutine, routineStatus, saveRoutine } from '@/agent/claude';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async () => json(await routineStatus()));
export const PUT = route(async ({ req }) => {
  const { url, token } = await parseBody(req, z.object({ url: z.string().max(300), token: z.string().max(500) }));
  await saveRoutine(url, token);
  return json(await routineStatus());
});
export const DELETE = route(async () => {
  await removeRoutine();
  return json(await routineStatus());
});
