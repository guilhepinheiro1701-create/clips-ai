/** POST a message to Lumi. Answers at once with both messages; the answer is followed at /messages/:id/stream. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { ask } from '@/agent/lumi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ chatId: z.string().max(40).optional(), text: z.string().trim().min(1).max(4000), page: z.string().max(200).optional(), think: z.boolean().optional() });

export const POST = route(async ({ req, user }) => json(await ask(user.id, await parseBody(req, Body))));
