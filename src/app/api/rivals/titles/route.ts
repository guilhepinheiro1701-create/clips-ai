/** POST {titles}: each title's grade, with what holds it back, best first. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { scoreTitles } from '@/rivals/service';

export const runtime = 'nodejs';

const schema = z.object({ titles: z.array(z.string().trim().min(1).max(300)).min(1).max(20) });
export const POST = route(async ({ req, user }) => json({ titles: await scoreTitles(user.id, (await parseBody(req, schema)).titles) }));
