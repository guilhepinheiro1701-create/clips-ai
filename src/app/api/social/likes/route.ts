/** Liking our own posts: GET says where it is on and how it went, POST likes the newest post now (or, with `latest`, starts a round over the newest ones), PUT switches one network, DELETE forgets another account. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { likeState } from '@/services/self-like';
import { setLike } from '@/social/like';
import { likeLatest, likeRound, removeFan, switchFan, tryLike } from '@/social/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const network = z.enum(['youtube', 'instagram', 'facebook']);
const schema = z.object({ platform: network, on: z.boolean(), /** The id of another account of the owner's, instead of the one that posts. */ fan: z.union([z.string().min(1).max(200), z.literal(false)]).optional() });

export const GET = route(async ({ user }) => json({ likes: await likeState(user.id), round: likeRound(user.id) }));

export const PUT = route(async ({ req, user }) => {
  const { platform, on, fan } = await parseBody(req, schema);
  if (fan) await switchFan(user.id, platform, fan, on);
  else await setLike(user.id, platform, on);
  return json({ likes: await likeState(user.id) });
});

export const POST = route(async ({ req, user }) => {
  const { platform, fan, latest } = await parseBody(req, schema.omit({ on: true }).partial({ platform: true }).extend({ /** Instead: the newest posts of every network, with every account that is on. */ latest: z.number().int().min(1).max(20).optional() }).refine((b) => b.latest || b.platform, 'Say which network.'));
  if (latest || !platform) return json({ round: await likeLatest(user.id, latest) });
  const result = await tryLike(user.id, platform, fan || undefined);
  return json({ result, likes: await likeState(user.id) });
});

export const DELETE = route(async ({ req, user }) => {
  const q = new URL(req.url).searchParams;
  await removeFan(user.id, network.parse(q.get('platform')), z.string().min(1).max(200).parse(q.get('fan')));
  return json({ likes: await likeState(user.id) });
});
