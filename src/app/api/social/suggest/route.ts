/** Suggestions while typing # or @ in Revisão, for one network. */
import { z } from 'zod';
import { json, parseQuery, route } from '@/lib/api';
import { suggestHashtags, suggestMentions } from '@/social/suggest';
import { PLATFORMS } from '@/social/types';

export const runtime = 'nodejs';

export const GET = route(async ({ req, user }) => {
  const { platform, kind, q } = parseQuery(
    req,
    z.object({ platform: z.enum(PLATFORMS), kind: z.enum(['hashtag', 'mention']), q: z.string().max(100).default('') }),
  );
  return json(
    kind === 'hashtag'
      ? { hashtags: await suggestHashtags(user.id, platform, q) }
      : await suggestMentions(user.id, platform, q),
  );
});
