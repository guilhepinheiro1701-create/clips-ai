/** The posting mode: GET reads it (with ?try=JSON, what those settings would do), PUT changes it. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { MODES, NETWORKS, TIKTOK_PUBLIC } from '@/lib/autopost';
import { errors } from '@/lib/errors';
import { autopostState, saveAutopost } from '@/social/autopost';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  mode: z.enum(MODES), platforms: z.array(z.enum(NETWORKS)).max(4), times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)).min(1).max(8), tiktokPrivacy: z.string().max(40).nullable().transform((v) => v ?? TIKTOK_PUBLIC),
  includeOld: z.boolean(), autoRender: z.boolean(), minScore: z.number().min(0).max(100),
}).partial();

export const GET = route(async ({ req, user }) => {
  const raw = new URL(req.url).searchParams.get('try');
  if (!raw) return json(await autopostState(user.id));
  let trial: unknown;
  try { trial = JSON.parse(raw); } catch { throw errors.validation('Invalid settings.'); }
  const parsed = schema.safeParse(trial);
  if (!parsed.success) throw errors.validation('Invalid settings.');
  return json(await autopostState(user.id, parsed.data));
});

export const PUT = route(async ({ req, user }) => json(await saveAutopost(user.id, await parseBody(req, schema))));
