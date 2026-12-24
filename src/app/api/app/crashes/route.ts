/** Crashes of the phone app: POST the ones it wrote down, GET the last ones. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { addCrashes, appCrashes, crashReport } from '@/services/app-crashes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ user }) => json({ crashes: await appCrashes(user.id) }));

export const POST = route(async ({ req, user }) => {
  const { crashes } = await parseBody(req, z.object({ crashes: z.array(crashReport).min(1).max(20) }));
  return json({ added: await addCrashes(user.id, crashes) });
});
