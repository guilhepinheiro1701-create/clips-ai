/**
 * What the pipeline has learned from this user's clips, and a way to forget it.
 */
import { json, route } from '@/lib/api';
import { feedbackService } from '@/services/feedback';
import { MIN_EACH_SIDE, MIN_TRIMS, type FeedbackFamily } from '@/ai/taste';
import { factorLabel } from '@/types';

export const runtime = 'nodejs';

const FAMILIES: FeedbackFamily[] = ['video', 'shorts', 'long'];

export const GET = route(async ({ user }) => {
  const profiles = await Promise.all(FAMILIES.map((f) => feedbackService.profile(user.id, f)));
  return json({
    minimums: { eachSide: MIN_EACH_SIDE, trims: MIN_TRIMS },
    families: profiles.map((p) => ({
      family: p.family,
      counts: p.counts,
      taste: p.taste
        ? {
            strength: p.taste.strength,
            drivers: p.taste.drivers.map((d) => ({ label: factorLabel(d.factor), direction: d.direction })),
          }
        : null,
      edges: p.edges,
    })),
  });
});

export const DELETE = route(async ({ user }) => {
  const removed = await feedbackService.reset(user.id);
  return json({ removed });
});
