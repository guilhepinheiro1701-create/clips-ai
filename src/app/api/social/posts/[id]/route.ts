/** One post: read it, cancel it before it starts, or try a failed one again. */
import { z } from 'zod';
import { errors } from '@/lib/errors';
import { json, parseBody, route } from '@/lib/api';
import { changePost, listPosts } from '@/social/service';

export const runtime = 'nodejs';

export const GET = route<{ id: string }>(async ({ user, params }) => {
  const [post] = await listPosts(user.id, { id: params.id });
  if (!post) throw errors.notFound('Post');
  return json({ post });
});

export const PATCH = route<{ id: string }>(async ({ req, user, params }) => {
  const { action, scheduleAt } = await parseBody(
    req,
    z.object({ action: z.enum(['cancel', 'retry']), scheduleAt: z.string().datetime({ offset: true }).optional() }),
  );
  return json({ post: await changePost(user.id, params.id, action, scheduleAt ? new Date(scheduleAt) : null) });
});
