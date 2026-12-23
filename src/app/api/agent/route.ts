/** GET: whether Lumi can answer, the conversations and some questions to start with. */
import { env } from '@/lib/env';
import { json, route } from '@/lib/api';
import { chats } from '@/agent/lumi';
import { modelReady } from '@/agent/model';
import { suggestions } from '@/agent/suggest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ user }) => {
  const [state, list, ideas] = await Promise.all([modelReady(), chats(user.id), suggestions(user.id)]);
  return json({ available: env.SINGLE_USER, ...state, chats: list, suggestions: ideas });
});
