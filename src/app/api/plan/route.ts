/**
 * GET /api/plan — the championship plan as the Agenda shows it, for the phone:
 * campaigns with their rules, the daily slots, what each day has done, the
 * lessons and the view projection. The site keeps this in its bundle
 * (features/plan); serving it keeps the app from holding a second copy.
 */
import { prisma } from '@/lib/db';
import { json, route } from '@/lib/api';
import { listPosts } from '@/social/service';
import { planDays, planFacts } from '@/features/plan/plan-days';
import type { PlanPost } from '@/features/plan/plan-posts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ user }) => {
  const [posts, projects] = await Promise.all([
    listPosts(user.id, { limit: 200 }),
    prisma.project.findMany({ where: { userId: user.id }, select: { id: true, name: true } }),
  ]);
  // Dates as the browser gets them, so both read a post the same way.
  const plain = JSON.parse(JSON.stringify(posts)) as PlanPost[];
  return json({ ...planFacts(new Date()), days: planDays(plain, new Map(projects.map((p) => [p.id, p.name]))) });
});
