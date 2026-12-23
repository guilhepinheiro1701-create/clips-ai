/** GET ?metric=views&days=&platform=: which weekday and time of day did best. */
import { z } from 'zod';
import { json, parseQuery, route } from '@/lib/api';
import { postingHeat } from '@/services/analytics';
import { PLATFORMS } from '@/social/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Query = z.object({ metric: z.string().max(40).default('views'), days: z.coerce.number().int().min(0).max(3650).default(90), platform: z.enum(PLATFORMS).optional() });

export const GET = route(async ({ req, user }) => json(await postingHeat(user.id, parseQuery(req, Query))));
