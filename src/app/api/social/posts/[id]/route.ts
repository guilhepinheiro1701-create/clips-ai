/** One post: read it, cancel or change it before it starts, or try a failed one again. */
import { z } from 'zod';
import { errors } from '@/lib/errors';
import { json, parseBody, route } from '@/lib/api';
import { pollSchema } from '@/app/api/review/schema';
import { changePost, editPost, listPosts } from '@/social/service';

export const runtime = 'nodejs';

export const GET = route<{ id: string }>(async ({ user, params }) => {
  const [post] = await listPosts(user.id, { id: params.id });
  if (!post) throw errors.notFound('Post');
  return json({ post });
});

export const PATCH = route<{ id: string }>(async ({ req, user, params }) => {
  const { action, scheduleAt, ...words } = await parseBody(
    req,
    z.object({
      action: z.enum(['cancel', 'retry', 'edit']), scheduleAt: z.string().datetime({ offset: true }).optional(),
      // For edit; what is left out stays as it is.
      title: z.string().max(300).optional(), caption: z.string().max(5000).optional(), hashtags: z.array(z.string().trim().min(1).max(100)).max(30).optional(), poll: pollSchema.optional(),
    }),
  );
  const at = scheduleAt ? new Date(scheduleAt) : null;
  return json({ post: action === 'edit' ? await editPost(user.id, params.id, { ...words, ...(at ? { at } : {}) }) : await changePost(user.id, params.id, action, at) });
});
