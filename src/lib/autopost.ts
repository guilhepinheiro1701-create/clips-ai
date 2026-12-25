/**
 * Posting modes: who decides what goes out.
 *
 * manual: only the owner posts. approved ("Regrado"): every clip the owner
 * approves in Revisão gets a time by itself. free ("Sem leis"): every ready
 * clip does, approved or not. Pure and shared by server, site and tests; the
 * work is in src/social/autopost.ts.
 */
/** Who sees a TikTok post when nobody chose otherwise: everyone, the owner's rule. The app never asks. */
export const TIKTOK_PUBLIC = 'PUBLIC_TO_EVERYONE';

export const MODES = ['manual', 'approved', 'free'] as const;
export type PostingMode = (typeof MODES)[number];
export const NETWORKS = ['youtube', 'tiktok', 'instagram', 'facebook'] as const;
export type Network = (typeof NETWORKS)[number];

export interface AutopostSettings {
  mode: PostingMode;
  platforms: Network[];
  /** Times of day in Brasília, "HH:MM". One post per network at each: their count is the daily limit. */
  times: string[];
  /** Who sees a TikTok post whose text was never reviewed. TikTok accepts no default. */
  tiktokPrivacy: string;
  /** free: also clips that were ready before the mode was turned on. */
  includeOld: boolean;
  /** free: render the best clips of new projects without being asked. */
  autoRender: boolean;
  /** free: leave out unapproved clips scoring below this (0: none). */
  minScore: number;
  /** When the current mode was turned on (ISO). */
  since: string | null;
}

export const AUTOPOST_DEFAULTS: AutopostSettings = {
  mode: 'manual', platforms: [...NETWORKS], times: ['12:00', '18:00', '21:00'], tiktokPrivacy: TIKTOK_PUBLIC, includeOld: false, autoRender: true, minScore: 0, since: null,
};

/** What each network takes in a day from an app like this one: YouTube by its quota, TikTok by how many drafts may wait. */
export const DAILY_MOST: Record<Network, number> = { youtube: 6, tiktok: 5, instagram: 8, facebook: 8 };
/** Longest video, in seconds. */
export const LONGEST: Record<Network, number> = { youtube: 180, tiktok: 600, instagram: 900, facebook: 90 };

export const HORIZON_DAYS = 7;
/** Time the owner always has to look at a new post and take it out. */
export const NOTICE_MIN = 30;
const NEAR_MS = 45 * 60_000;
const DAY = 86_400_000;

export function cleanAutopost(raw: Partial<AutopostSettings> | null | undefined): AutopostSettings {
  const s = { ...AUTOPOST_DEFAULTS, ...(raw ?? {}) };
  const times = [...new Set((Array.isArray(s.times) ? s.times : []).filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)))].sort().slice(0, 8);
  return {
    mode: MODES.includes(s.mode) ? s.mode : 'manual',
    platforms: NETWORKS.filter((p) => Array.isArray(s.platforms) && s.platforms.includes(p)),
    times: times.length ? times : AUTOPOST_DEFAULTS.times,
    tiktokPrivacy: typeof s.tiktokPrivacy === 'string' && s.tiktokPrivacy ? s.tiktokPrivacy.slice(0, 40) : TIKTOK_PUBLIC,
    includeOld: s.includeOld === true,
    autoRender: s.autoRender !== false,
    minScore: Math.max(0, Math.min(100, Math.round(Number(s.minScore) || 0))),
    since: typeof s.since === 'string' ? s.since : null,
  };
}

/** The day in Brasília, which has kept UTC-3 all year since 2019. */
export const brDay = (at: number) => new Date(at - 3 * 3_600_000).toISOString().slice(0, 10);

export interface Candidate { clipId: string; group: string; platforms: Network[] }
export interface Taken { platform: string; at: number; group?: string | null }
export interface Slot { clipId: string; platform: Network; at: number }

/**
 * Give every candidate its next free time on each network, in the order they
 * come. A time is free when nothing else goes out there within 45 minutes and
 * the day still has room; two posts of the same source in a row are avoided
 * while another clip could go instead.
 */
export function assign(queue: Candidate[], taken: Taken[], s: Pick<AutopostSettings, 'times' | 'platforms'>, now: number): Slot[] {
  const out: Slot[] = [];
  const days = Array.from({ length: HORIZON_DAYS + 1 }, (_, i) => brDay(now + i * DAY));
  for (const platform of s.platforms) {
    const posts = taken.filter((t) => t.platform === platform).sort((a, b) => a.at - b.at);
    const waiting = queue.filter((c) => c.platforms.includes(platform));
    const limit = Math.min(s.times.length, DAILY_MOST[platform]);
    for (const day of days) {
      let used = posts.filter((p) => brDay(p.at) === day).length;
      for (const time of s.times) {
        if (!waiting.length || used >= limit) break;
        const at = Date.parse(`${day}T${time}:00-03:00`);
        if (at < now + NOTICE_MIN * 60_000 || posts.some((p) => Math.abs(p.at - at) < NEAR_MS)) continue;
        const before = posts.filter((p) => p.at < at).at(-1)?.group;
        const other = before ? waiting.findIndex((c) => c.group !== before) : 0;
        const [pick] = waiting.splice(Math.max(0, other), 1);
        out.push({ clipId: pick!.clipId, platform, at });
        posts.push({ platform, at, group: pick!.group });
        posts.sort((a, b) => a.at - b.at);
        used++;
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
