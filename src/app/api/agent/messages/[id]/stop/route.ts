/** POST: stop an answer that is being written. */
import { json, route } from '@/lib/api';
import { stop } from '@/agent/lumi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = route<{ id: string }>(async ({ user, params }) => {
  await stop(user.id, params.id);
  return json({ ok: true });
});
