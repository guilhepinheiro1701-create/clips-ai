/** Shared by the routes that show frames to an AI: which moments, how large, on one sheet or apart. */
import 'server-only';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { parseQuery } from '@/lib/api';
import { clamp, round } from '@/lib/utils';
import { contactSheet } from '@/video/layer-art';

const query = z.object({
  times: z.string().optional(),
  from: z.coerce.number().min(0).optional(),
  to: z.coerce.number().min(0).optional(),
  count: z.coerce.number().int().min(1).max(24).default(6),
  width: z.coerce.number().int().min(120).max(1080).optional(),
  sheet: z.enum(['0', '1']).default('1'),
});

export function framesQuery(req: NextRequest) {
  const q = parseQuery(req, query);
  const times = q.times?.split(',').map(Number).filter((t) => Number.isFinite(t) && t >= 0).slice(0, 24);
  const n = times?.length || q.count;
  // One frame is looked at closely; twelve are scanned.
  return { ...q, times: times?.length ? times : undefined, sheet: q.sheet === '1', width: q.width ?? (n <= 1 ? 720 : n <= 4 ? 400 : n <= 8 ? 300 : 230) };
}

/** `n` moments spread over a stretch, away from its very ends. */
export function spread(from: number, to: number, n: number): number[] {
  const length = Math.max(0.1, to - from);
  return Array.from({ length: n }, (_, i) => round(from + (length * (i + 0.5)) / n, 2));
}

const label = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

export async function framesResponse(frames: Array<{ timeSec: number; image: Buffer }>, q: { sheet: boolean; width: number }) {
  const times = frames.map((f) => f.timeSec);
  if (!q.sheet || frames.length === 1) return { times, images: frames.map((f) => f.image.toString('base64')) };
  const columns = clamp(Math.floor(1560 / (q.width + 8)), 1, 8);
  const sheet = await contactSheet(frames.map((f) => ({ image: f.image, label: label(f.timeSec) })), columns);
  return { times, images: [sheet.toString('base64')] };
}
