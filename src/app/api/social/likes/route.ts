/** Liking our own posts: GET says where it is on and how it went, POST likes the newest post now, PUT switches one network, DELETE forgets the other account. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { likeState } from '@/services/self-like';
import { setLike } from '@/social/like';
import { removeFan, switchFan, tryLike } from '@/social/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const network = z.enum(['youtube', 'instagram', 'facebook']);
const schema = z.object({ platform: network, on: z.boolean(), /** The owner's other account instead of the one that posts. */ fan: z.boolean().optional() });

export const GET = route(async ({ user }) => json({ likes: await likeState(user.id) }));

export const PUT = route(async ({ req, user }) => {
  const { platform, on, fan } = await parseBody(req, schema);
  if (fan) await switchFan(user.id, platform, on);
  else await setLike(user.id, platform, on);
  return json({ likes: await likeState(user.id) });
});

export const POST = route(async ({ req, user }) => {
  const { platform, fan } = await parseBody(req, schema.omit({ on: true }));
  const result = await tryLike(user.id, platform, Boolean(fan));
  return json({ result, likes: await likeState(user.id) });
});

export const DELETE = route(async ({ req, user }) => {
  const platform = network.parse(new URL(req.url).searchParams.get('platform'));
  await removeFan(user.id, platform);
  return json({ likes: await likeState(user.id) });
});
