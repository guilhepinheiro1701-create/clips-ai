/** Posts: the history (optionally of one clip), and queueing a clip on accounts. */
import { z } from 'zod';
import { json, parseBody, parseQuery, route } from '@/lib/api';
import { countPosts, createPosts, listPosts } from '@/social/service';

export const runtime = 'nodejs';

const query = z.object({
  clipId: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const GET = route(async ({ req, user }) => {
  const q = parseQuery(req, query);
  const [posts, counts] = await Promise.all([listPosts(user.id, q), q.clipId ? undefined : countPosts(user.id)]);
  return json({ posts, counts });
});

const target = z.object({
  accountId: z.string().min(1).max(64),
  title: z.string().max(300).default(''),
  // YouTube's limit; the other networks take 2,200, cut when the post goes out.
  caption: z.string().max(5000).default(''),
  hashtags: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
  privacy: z.string().max(40).nullish(),
  options: z.record(z.unknown()).optional(),
});

const body = z.object({
  clipId: z.string().min(1).max(64),
  targets: z.array(target).min(1).max(10),
  /** ISO time; empty or past = now. */
  scheduleAt: z.string().datetime({ offset: true }).nullish(),
});

export const POST = route(async ({ req, user }) => {
  const b = await parseBody(req, body);
  const posts = await createPosts(user.id, { clipId: b.clipId, targets: b.targets, scheduleAt: b.scheduleAt ? new Date(b.scheduleAt) : null });
  return json({ posts }, { status: 201 });
});
