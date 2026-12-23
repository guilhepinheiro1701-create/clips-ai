/** GET ?platform=&days=: the connected accounts over the last days, read live. */
import { z } from 'zod';
import { json, parseQuery, route } from '@/lib/api';
import { channelReport } from '@/services/analytics';
import { PLATFORMS } from '@/social/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Query = z.object({ days: z.coerce.number().int().min(1).max(365).default(28), platform: z.enum(PLATFORMS).optional() });

export const GET = route(async ({ req, user }) => {
  const q = parseQuery(req, Query);
  return json({ channels: await channelReport(user.id, q.platform, q.days) });
});
