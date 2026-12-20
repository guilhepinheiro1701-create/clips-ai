/**
 * Phone notifications (src/services/push.ts): the ntfy topic URL that gets
 * posts, goals and the daily summary. POST sends a test message.
 */
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { json, parseBody, route } from '@/lib/api';
import { parsePushUrl, sendTo } from '@/services/push';

export const runtime = 'nodejs';

const putSchema = z.object({ url: z.string().trim().max(300).nullable() });

async function view(userId: string) {
  const s = await prisma.userSettings.upsert({ where: { userId }, create: { userId }, update: {}, select: { pushUrl: true } });
  return { url: s.pushUrl };
}

export const GET = route(async ({ user }) => json(await view(user.id)));

export const PUT = route(async ({ req, user }) => {
  const { url } = await parseBody(req, putSchema);
  if (url && !parsePushUrl(url)) throw errors.validation('Use the topic address from the ntfy app, like https://ntfy.sh/your-topic.');
  await prisma.userSettings.upsert({
    where: { userId: user.id },
    create: { userId: user.id, pushUrl: url || null },
    update: { pushUrl: url || null },
  });
  return json(await view(user.id));
});

export const POST = route(async ({ user }) => {
  const { url } = await view(user.id);
  if (!url) throw errors.validation('Save a topic first.');
  try {
    await sendTo(url, {
      title: 'ClipForge conectado',
      body: 'Daqui pra frente chegam aqui: vídeo postado, post que falhou, metas batidas e o resumo do dia às 21:30.',
      tags: ['tada'],
    });
  } catch (err) {
    throw errors.validation(`Could not reach ntfy: ${(err as Error).message}`);
  }
  return json({ ok: true });
});
