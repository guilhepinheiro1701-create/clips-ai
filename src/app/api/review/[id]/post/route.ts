/** Post the reviewed clip on some platforms, or on all connected ones ("Postar em todas"). */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { postFromReview } from '@/social/review';
import { PLATFORMS } from '@/social/types';

export const runtime = 'nodejs';

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const b = await parseBody(
    req,
    z.object({ platforms: z.union([z.literal('all'), z.array(z.enum(PLATFORMS)).min(1)]), scheduleAt: z.string().datetime({ offset: true }).nullish() }),
  );
  return json(await postFromReview(user.id, params.id, { platforms: b.platforms, scheduleAt: b.scheduleAt ? new Date(b.scheduleAt) : null }), { status: 201 });
});
