/** The plan worked out per day, for readers that are not the site's own page (GET /api/plan). */
import { CAMPAIGNS, DAILY_SLOTS, LESSONS, PLAN_UPDATED, SCENARIOS, daysLeft, projectViews } from './plan-data';
import { campaignByName, dayKey, postDay, slotOf, videosIn, type PlanPost } from './plan-posts';

export interface PlanDay {
  /** Different clips; one clip on four networks is one video. */
  videos: number;
  /** Daily slots that already have a post near them. */
  slots: string[];
  /** Videos per campaign slug. */
  done: Record<string, number>;
}

export function planDays(posts: PlanPost[], projects: Map<string, string>): Record<string, PlanDay> {
  const byDay = new Map<string, PlanPost[]>();
  for (const p of posts) {
    const key = postDay(p);
    if (key) byDay.set(key, [...(byDay.get(key) ?? []), p]);
  }
  return Object.fromEntries(
    [...byDay].map(([key, list]) => {
      const of = new Map<string, PlanPost[]>();
      for (const p of list) {
        const slug = p.projectId ? campaignByName(projects.get(p.projectId) ?? '')?.slug : undefined;
        if (slug) of.set(slug, [...(of.get(slug) ?? []), p]);
      }
      return [
        key,
        {
          videos: videosIn(list),
          slots: [...new Set(list.map(slotOf).filter((s): s is string => s !== null))].sort(),
          done: Object.fromEntries([...of].map(([slug, l]) => [slug, videosIn(l)])),
        },
      ];
    }),
  );
}

export function planFacts(now: Date) {
  const today = dayKey(now);
  const last = CAMPAIGNS.reduce((m, c) => (c.end > m ? c.end : m), today);
  const start = new Date(`${today}T12:00:00-03:00`).getTime();
  return {
    updated: PLAN_UPDATED,
    today,
    campaigns: CAMPAIGNS.map((c) => ({ ...c, daysLeft: daysLeft(c.end, now) })),
    slots: DAILY_SLOTS,
    lessons: LESSONS,
    scenarios: SCENARIOS,
    projection: projectViews(new Date(`${today}T00:00:00-03:00`), new Date(`${last}T23:59:00-03:00`)).map((p, i) => ({
      ...p,
      date: dayKey(new Date(start + i * 86_400_000)),
    })),
  };
}
