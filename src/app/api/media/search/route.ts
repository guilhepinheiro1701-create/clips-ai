/** Find footage on YouTube by words. */
import { z } from 'zod';
import { json, parseQuery, route } from '@/lib/api';
import { AppError } from '@/lib/errors';
import { searchVideos } from '@/services/media';

export const runtime = 'nodejs';
export const maxDuration = 120;

const query = z.object({ q: z.string().trim().min(2).max(200), limit: z.coerce.number().int().min(1).max(20).default(10) });

export const GET = route(async ({ req }) => {
  const { q, limit } = parseQuery(req, query);
  const videos = await searchVideos(q, limit).catch((err: Error) => {
    throw new AppError('upload_failed', `YouTube could not be searched: ${err.message}`);
  });
  return json({ videos });
}, { rateLimit: 'api' });
