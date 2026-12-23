/**
 * Posts as the Agenda sees them: when each one went (or goes) out, in
 * São Paulo time, and which championship campaign it counts for.
 */
import type { Post } from '@/features/post/posts';
import { CAMPAIGNS, DAILY_SLOTS, type PlanCampaign } from './plan-data';

export const TZ = 'America/Sao_Paulo';

export type PlanPost = Post;

/** Posts that count toward a day: out, or on their way. */
export const COUNTED = ['scheduled', 'posting', 'processing', 'published'];

export function dayKey(d: Date) {
  return d.toLocaleDateString('en-CA', { timeZone: TZ });
}

function when(p: PlanPost) {
  const at = p.publishedAt ?? p.scheduledAt;
  return at ? new Date(at) : null;
}

export function postDay(p: PlanPost) {
  if (!COUNTED.includes(p.status)) return null;
  const at = when(p);
  return at ? dayKey(at) : null;
}

export function postTime(p: PlanPost) {
  const at = when(p);
  return at ? at.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TZ }) : null;
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
};

/** The daily slot a post belongs to: the closest one to its time. */
export function slotOf(p: PlanPost) {
  const t = postTime(p);
  if (!t) return null;
  const at = minutes(t);
  return DAILY_SLOTS.reduce((best, s) => (Math.abs(minutes(s) - at) < Math.abs(minutes(best) - at) ? s : best), DAILY_SLOTS[0]!);
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/** A campaign from a project's name ("Cortes Lumo 12/12" is Lumo). */
export function campaignByName(name: string): PlanCampaign | null {
  const n = norm(name);
  return CAMPAIGNS.find((c) => n.includes(norm(c.name)) || n.includes(c.hashtag.slice(1))) ?? null;
}

/** Campaigns running on a day. */
export const running = (key: string) => CAMPAIGNS.filter((c) => c.start <= key && c.end >= key);
export const quotaOn = (key: string) => running(key).reduce((n, c) => n + c.perDay, 0);
/** One clip goes to every network but counts once against the quota. */
export const videosIn = (posts: PlanPost[]) => new Set(posts.map((p) => p.clipId ?? p.id)).size;
