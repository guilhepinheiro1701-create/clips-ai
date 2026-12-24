/** Liking our own posts: GET says where it is on and how it went, PUT switches one network. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { likeState } from '@/services/self-like';
import { setLike } from '@/social/like';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({ platform: z.enum(['youtube', 'instagram', 'facebook']), on: z.boolean() });

export const GET = route(async ({ user }) => json({ likes: await likeState(user.id) }));

export const PUT = route(async ({ req, user }) => {
  const { platform, on } = await parseBody(req, schema);
  await setLike(user.id, platform, on);
  return json({ likes: await likeState(user.id) });
});
