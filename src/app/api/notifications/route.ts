import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { notificationService } from '@/services/notifications';

export const runtime = 'nodejs';

export const GET = route(async ({ user }) => {
  const [items, unread] = await Promise.all([
    notificationService.list(user.id, 30),
    notificationService.unreadCount(user.id),
  ]);
  return json({ items, unread });
});

const patchSchema = z.object({
  ids: z.array(z.string().cuid()).max(100).optional(),
});

export const PATCH = route(async ({ req, user }) => {
  const { ids } = await parseBody(req, patchSchema);
  await notificationService.markRead(user.id, ids);
  return json({ ok: true, unread: await notificationService.unreadCount(user.id) });
});

export const DELETE = route(async ({ user }) => {
  await notificationService.clear(user.id);
  return json({ ok: true });
});
