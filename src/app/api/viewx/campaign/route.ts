/** POST /api/viewx/campaign {slug, action} — enter or leave a Viewx campaign. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { setViewxCampaign } from '@/viewx/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({ slug: z.string().trim().regex(/^[a-z0-9-]{2,120}$/), action: z.enum(['join', 'leave']) });

export const POST = route(async ({ req }) => {
  const { slug, action } = await parseBody(req, schema);
  return json(await setViewxCampaign(slug, action));
});
