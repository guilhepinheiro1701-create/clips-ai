/** GET ?by=hour&metric=views&days=&platform=: one number compared between groups of videos. */
import { z } from 'zod';
import { json, parseQuery, route } from '@/lib/api';
import { PATTERNS } from '@/lib/analytics';
import { videoPatterns } from '@/services/analytics';
import { PLATFORMS } from '@/social/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Query = z.object({ by: z.enum(PATTERNS), metric: z.string().max(40).default('views'), days: z.coerce.number().int().min(0).max(3650).default(90), platform: z.enum(PLATFORMS).optional() });

export const GET = route(async ({ req, user }) => json(await videoPatterns(user.id, parseQuery(req, Query))));
