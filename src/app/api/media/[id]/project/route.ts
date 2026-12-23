/** Start a project from a library video. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { projectFromMedia } from '@/services/media-project';

export const runtime = 'nodejs';

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const { name } = await parseBody(req, z.object({ name: z.string().max(120).optional() }));
  return json({ projectId: await projectFromMedia(user.id, params.id, name) }, { status: 201 });
});
