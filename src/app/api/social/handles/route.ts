/** The creators' @ on each network (the same creator has a different @ per network). */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { listHandles, saveHandle } from '@/social/suggest';
import { PLATFORMS } from '@/social/types';

export const runtime = 'nodejs';

const handleSchema = z.object({
  platform: z.enum(PLATFORMS),
  handle: z.string().min(1).max(61),
  name: z.string().max(100).default(''),
  avatarUrl: z.string().url().max(2000).nullish(),
  followers: z.number().int().min(0).nullish(),
  verified: z.boolean().optional(),
});

export const GET = route(async ({ user }) => json({ handles: await listHandles(user.id) }));

/** Save one; `used` (picked from the suggestions) also counts a use. */
export const POST = route(async ({ req, user }) => {
  const b = await parseBody(req, handleSchema.extend({ used: z.boolean().optional() }));
  const { used, ...input } = b;
  return json({ handle: await saveHandle(user.id, { ...input, name: input.name || input.handle }, used) }, { status: 201 });
});
