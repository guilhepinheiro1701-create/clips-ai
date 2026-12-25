/** One followed channel: GET its numbers day by day and its videos, PATCH {note, alerts}, DELETE to stop following. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { removeRival, rivalDetail, updateRival } from '@/rivals/service';
import { daysOf } from '../schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route<{ id: string }>(async ({ req, user, params }) => json(await rivalDetail(user.id, params.id, daysOf(req.nextUrl.searchParams))));

const schema = z.object({ note: z.string().trim().max(300).optional(), alerts: z.boolean().optional() });
export const PATCH = route<{ id: string }>(async ({ req, user, params }) => json({ rival: await updateRival(user.id, params.id, await parseBody(req, schema)) }));

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  await removeRival(user.id, params.id);
  return json({ ok: true });
});
