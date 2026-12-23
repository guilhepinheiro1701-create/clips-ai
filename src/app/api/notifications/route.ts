import { z } from 'zod';
import { json, parseBody, parseQuery, route } from '@/lib/api';
import { notificationService } from '@/services/notifications';

export const runtime = 'nodejs';

export const maxDuration = 60;

const sinceSchema = z.object({
  after: z.string().datetime({ offset: true }).optional(),
  /** Ids already seen at `after`'s own millisecond: they do not end a wait. */
  seen: z.string().max(4000).optional(),
  /** Hold the answer this many seconds when there is nothing new yet, so a phone hears at once without asking all the time. */
  wait: z.coerce.number().min(0).max(50).default(0),
});

/** The inbox; or with `after`, what came since then (the phone app's background check). */
export const GET = route(async ({ req, user }) => {
  const { after, seen, wait } = parseQuery(req, sinceSchema);
  if (after) {
    await notificationService.appSeen(user.id);
    const known = new Set(seen?.split(',') ?? []);
    const until = Date.now() + wait * 1000;
    for (;;) {
      const now = new Date();
      const items = (await notificationService.since(user.id, new Date(after))).filter((n) => !known.has(n.id));
      if (items.length || Date.now() >= until || req.signal.aborted) return json({ items, now });
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  const [items, unread] = await Promise.all([
    notificationService.list(user.id, 30),
    notificationService.unreadCount(user.id),
  ]);
  return json({ items, unread, now: new Date() });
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
