/** POST: one YouTube Analytics report as asked (read only). */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { youtubeQuery } from '@/services/analytics';

export const runtime = 'nodejs';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Body = z.object({ metrics: z.string().min(1).max(500), dimensions: z.string().max(200).optional(), filters: z.string().max(4000).optional(), sort: z.string().max(200).optional(), startDate: day, endDate: day, maxResults: z.number().int().min(1).max(500).optional() });

export const POST = route(async ({ req, user }) => json(await youtubeQuery(user.id, await parseBody(req, Body))));
