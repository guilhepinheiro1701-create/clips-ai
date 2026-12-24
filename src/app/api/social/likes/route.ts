/** Liking our own posts: GET says where it is on and how it went, POST likes the newest post now, PUT switches one network, DELETE forgets another account. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { likeState } from '@/services/self-like';
import { setLike } from '@/social/like';
import { removeFan, switchFan, tryLike } from '@/social/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const network = z.enum(['youtube', 'instagram', 'facebook']);
const schema = z.object({ platform: network, on: z.boolean(), /** The id of another account of the owner's, instead of the one that posts. */ fan: z.union([z.string().min(1).max(200), z.literal(false)]).optional() });

export const GET = route(async ({ user }) => json({ likes: await likeState(user.id) }));

export const PUT = route(async ({ req, user }) => {
  const { platform, on, fan } = await parseBody(req, schema);
  if (fan) await switchFan(user.id, platform, fan, on);
  else await setLike(user.id, platform, on);
  return json({ likes: await likeState(user.id) });
});

export const POST = route(async ({ req, user }) => {
  const { platform, fan } = await parseBody(req, schema.omit({ on: true }));
  const result = await tryLike(user.id, platform, fan || undefined);
  return json({ result, likes: await likeState(user.id) });
});

export const DELETE = route(async ({ req, user }) => {
  const q = new URL(req.url).searchParams;
  await removeFan(user.id, network.parse(q.get('platform')), z.string().min(1).max(200).parse(q.get('fan')));
  return json({ likes: await likeState(user.id) });
});
