/** POST: the owner's tap on a card of a message (confirm, refuse, tick a task). Answers with the message as it is now. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { act } from '@/agent/lumi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ card: z.number().int().min(0).max(50), action: z.enum(['yes', 'no', 'check']), item: z.number().int().min(0).max(50).optional() });

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const { card, action, item } = await parseBody(req, Body);
  return json({ message: await act(user.id, params.id, card, action, item) });
});
