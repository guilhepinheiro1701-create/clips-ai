/**
 * GET /api/rivals?days=30: the followed channels, their videos against each channel's usual, and what the winners share.
 * POST {profile, platform?, note?}: follow a channel, by link or @.
 */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { RIVAL_PLATFORMS } from '@/lib/rivals/types';
import { addRival, rivalReport } from '@/rivals/service';
import { daysOf } from './schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ req, user }) => json(await rivalReport(user.id, daysOf(req.nextUrl.searchParams))));

const schema = z.object({ profile: z.string().trim().min(1).max(300), platform: z.enum(RIVAL_PLATFORMS).optional(), note: z.string().trim().max(300).optional() });
export const POST = route(async ({ req, user }) => json({ rival: await addRival(user.id, await parseBody(req, schema)) }));
