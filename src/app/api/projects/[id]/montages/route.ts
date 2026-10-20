/** A project's montages: list them, or join some rendered clips into a new one. */
import { z } from 'zod';
import { json, parseBody, route } from '@/lib/api';
import { requireOwnedProject } from '@/services/projects';
import { montageService } from '@/services/montage';

export const runtime = 'nodejs';

const schema = z.object({
  clipIds: z.array(z.string().cuid()).min(2).max(30),
  transition: z.enum(['cut', 'fade']).default('fade'),
  name: z.string().trim().max(120).optional(),
});

export const GET = route<{ id: string }>(async ({ user, params }) => {
  const project = await requireOwnedProject(params.id, user.id);
  return json({ montages: await montageService.list(user.id, project.id) });
});

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const project = await requireOwnedProject(params.id, user.id);
  const body = await parseBody(req, schema);
  const montage = await montageService.create(user.id, project.id, body);
  return json({ montage: { ...montage, sizeBytes: Number(montage.sizeBytes) } }, { status: 202 });
});
