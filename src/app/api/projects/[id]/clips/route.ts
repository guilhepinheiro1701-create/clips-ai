/** Make a clip of any stretch of the project's video. */
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { aspectRatioSchema } from '@/lib/validation';
import { clipSelect, toClipDto } from '@/services/clips';
import type { AspectRatio } from '@/types';
import { createClip } from '@/services/new-clip';

export const runtime = 'nodejs';
export const maxDuration = 300;

const schema = z
  .object({
    start: z.number().min(0),
    end: z.number().positive(),
    title: z.string().trim().max(200).optional(),
    onScreenTitle: z.string().trim().max(300).nullable().optional(),
    keywords: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    aspectRatio: aspectRatioSchema.optional(),
  })
  .refine((b) => b.end > b.start, 'The clip end must come after its start.');

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const body = await parseBody(req, schema);
  const id = await createClip(user.id, params.id, { ...body, aspectRatio: body.aspectRatio as AspectRatio | undefined });
  return json({ clip: toClipDto(await prisma.clip.findUniqueOrThrow({ where: { id }, select: clipSelect })) }, { status: 201 });
}, { rateLimit: 'job' });
