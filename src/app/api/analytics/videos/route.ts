/** GET ?days=&platform=&outside=1&refresh=1: every published video with its numbers. */
import { z } from 'zod';
import { json, parseQuery, route } from '@/lib/api';
import { videoTable } from '@/services/analytics';
import { PLATFORMS } from '@/social/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const Query = z.object({ days: z.coerce.number().int().min(0).max(3650).default(30), platform: z.enum(PLATFORMS).optional(), outside: z.coerce.boolean().default(false), refresh: z.coerce.boolean().default(false) });

export const GET = route(async ({ req, user }) => json(await videoTable(user.id, parseQuery(req, Query))));
