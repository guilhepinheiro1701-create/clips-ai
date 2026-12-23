/** GET ?ref=<post id, link or platform:id>: everything known about one video. */
import { z } from 'zod';
import { json, parseQuery, route } from '@/lib/api';
import { videoReport } from '@/services/analytics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ req, user }) => json({ video: await videoReport(user.id, parseQuery(req, z.object({ ref: z.string().min(1).max(500) })).ref) }));
