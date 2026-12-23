/** One conversation with Lumi: GET its messages, DELETE it. */
import { json, route } from '@/lib/api';
import { chatMessages, removeChat } from '@/agent/lumi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route<{ id: string }>(async ({ user, params }) => json(await chatMessages(user.id, params.id)));
export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  await removeChat(user.id, params.id);
  return json({ ok: true });
});
