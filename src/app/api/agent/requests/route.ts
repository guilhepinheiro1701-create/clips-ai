/** What the owner asked Claude through Lumi: GET ?status=open|done|all, PATCH {id, status, reply} (both used by the MCP tools). */
import { z } from 'zod';
import { json, parseBody, parseQuery, route } from '@/lib/api';
import { answerRequest, listRequests } from '@/agent/claude';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ req, user }) => json({ requests: await listRequests(user.id, parseQuery(req, z.object({ status: z.enum(['open', 'done', 'all']).default('open') })).status) }));

const Body = z.object({ id: z.string().max(40), status: z.enum(['working', 'done']), reply: z.string().trim().max(6000).default('') });
export const PATCH = route(async ({ req, user }) => {
  const { id, status, reply } = await parseBody(req, Body);
  return json(await answerRequest(user.id, id, status, reply));
});
