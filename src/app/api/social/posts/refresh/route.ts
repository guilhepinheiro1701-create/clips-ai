/** Point a clip's scheduled posts at its newest render. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { refreshScheduled } from '@/social/service';

export const runtime = 'nodejs';

const body = z.object({ clipId: z.string().min(1).max(64) });

export const POST = route(async ({ req, user }) => json(await refreshScheduled(user.id, (await parseBody(req, body)).clipId)));
