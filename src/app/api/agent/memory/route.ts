/** What Lumi remembers: GET, POST {text} adds, POST {study: true} studies the channel now, DELETE ?id= forgets one. */
import { z } from 'zod';
import { json, parseBody, parseQuery, route } from '@/lib/api';
import { prisma } from '@/lib/db';
import { lessonNow } from '@/agent/ahead';
import { NOTES } from '@/agent/knowledge';
import { studiedAt, studyChannel } from '@/agent/study';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const list = async (userId: string) => {
  const rows = await prisma.agentMemory.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { id: true, kind: true, text: true } });
  const themes = [...new Set(NOTES.map((n) => n.theme))].map((theme) => ({ theme, notes: NOTES.filter((n) => n.theme === theme).map((n) => n.title) }));
  return { facts: rows.filter((r) => r.kind === 'fact'), taught: rows.filter((r) => r.kind === 'taught').map((r) => ({ ...r, text: lessonNow(r.text) })), lessons: rows.filter((r) => r.kind === 'lesson'), studiedAt: await studiedAt(userId), themes };
};

export const GET = route(async ({ user }) => json(await list(user.id)));
export const POST = route(async ({ req, user }) => {
  const b = await parseBody(req, z.union([z.object({ text: z.string().trim().min(3).max(300), kind: z.enum(['fact', 'taught']).default('fact') }), z.object({ study: z.literal(true) })]));
  if ('study' in b) await studyChannel(user.id);
  else await prisma.agentMemory.create({ data: { userId: user.id, text: b.text, kind: b.kind } });
  return json(await list(user.id));
});
export const DELETE = route(async ({ req, user }) => {
  const { id } = parseQuery(req, z.object({ id: z.string().max(40) }));
  await prisma.agentMemory.deleteMany({ where: { id, userId: user.id } });
  return json(await list(user.id));
});
