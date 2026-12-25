/**
 * Suggestions while the owner types # or @ in Revisão, per network.
 *
 * - Hashtags: the ones the owner already used on that network (posts and
 *   review texts), then a short list each network's own feed is known for.
 *   No network gives apps hashtag counts, so none are shown.
 * - @: the handle directory (SocialHandle), the handles already mentioned on
 *   that network, and a live lookup on the network itself. YouTube searches
 *   channels by name (with subscribers). Instagram and TikTok give apps no
 *   search by name, only a check of an exact @ (Instagram Business
 *   Discovery, TikTok's public creator embed), so the candidates checked
 *   there are the @ typed plus the @ of the channels YouTube finds for it.
 *
 * The same creator has a different @ on each network; directory rows share
 * the creator's name, which is how a caption moves between networks.
 */
import 'server-only';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { lookupUsername } from './instagram';
import { lookupProfile } from './tiktok';
import { tokensFor } from './service';
import type { Platform } from './types';
import { searchChannels } from './youtube';

/** What the most viewed clips use, then each network's own feed tags (no counts: the networks do not give them to apps). */
const POPULAR: Record<Platform, string[]> = {
  youtube: ['cortes', 'podcast', 'futebol', 'humor', 'politica', 'fyp', 'viral', 'shorts', 'games', 'curiosidades', 'shortsfeed', 'shortsviral', 'shortsvideo'],
  tiktok: ['fyp', 'cortes', 'podcast', 'futebol', 'humor', 'politica', 'viral', 'paravoce', 'games', 'curiosidades', 'foryou', 'fy', 'foryoupage'],
  instagram: ['cortes', 'podcast', 'futebol', 'humor', 'reelsinstagram', 'negocios', 'mentalidade', 'viral', 'reels', 'games', 'reelsbrasil', 'explore'],
  facebook: ['cortes', 'podcast', 'futebol', 'humor', 'politica', 'brasil', 'reels', 'viral', 'games', 'curiosidades', 'facebookreels'],
};

const TAG_IN_TEXT = /(?:^|[^\w&])#([\p{L}\p{N}_]{1,100})/gu;
const MENTION_IN_TEXT = /(?:^|[^\w.])@([A-Za-z0-9._]{2,30})/g;

export const norm = (s: string) => s.trim().replace(/^[#@]+/, '').toLowerCase();

interface PlatformText {
  title?: string;
  caption?: string;
  hashtags?: string[];
}

/** Everything the owner wrote for one network: posts and review texts. */
async function history(userId: string, platform: Platform) {
  const [posts, items] = await Promise.all([
    prisma.socialPost.findMany({ where: { userId, platform }, select: { title: true, caption: true, hashtags: true } }),
    prisma.reviewItem.findMany({ where: { userId }, select: { texts: true } }),
  ]);
  const texts: PlatformText[] = [
    ...posts,
    ...items.map((i) => ((i.texts ?? {}) as Partial<Record<Platform, PlatformText>>)[platform]).filter((t): t is PlatformText => Boolean(t)),
  ];
  const tags = new Map<string, { tag: string; uses: number }>();
  const mentions = new Map<string, { handle: string; uses: number }>();
  const bump = <T extends { uses: number }>(m: Map<string, T>, key: string, make: () => T) => {
    const hit = m.get(key) ?? make();
    hit.uses++;
    m.set(key, hit);
  };
  for (const t of texts) {
    const body = `${t.title ?? ''}\n${t.caption ?? ''}`;
    const found = [...(t.hashtags ?? []), ...[...body.matchAll(TAG_IN_TEXT)].map((m) => m[1]!)];
    for (const raw of new Set(found.map((x) => x.replace(/^#+/, '').trim()).filter(Boolean))) bump(tags, raw.toLowerCase(), () => ({ tag: raw, uses: 0 }));
    for (const raw of new Set([...body.matchAll(MENTION_IN_TEXT)].map((m) => m[1]!))) bump(mentions, raw.toLowerCase(), () => ({ handle: raw, uses: 0 }));
  }
  return { tags, mentions };
}

/** Starts-with first, then contains; ties by use. */
function rank<T>(list: T[], q: string, key: (t: T) => string[], uses: (t: T) => number): T[] {
  const score = (t: T) => {
    const keys = key(t).map((k) => k.toLowerCase());
    if (!q) return 1;
    if (keys.some((k) => k.startsWith(q))) return 2;
    if (keys.some((k) => k.includes(q))) return 1;
    return 0;
  };
  return list
    .map((t) => ({ t, s: score(t) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || uses(b.t) - uses(a.t))
    .map((x) => x.t);
}

export interface HashtagSuggestion {
  tag: string;
  /** Times the owner used it (on this network, or on `from`). */
  uses: number;
  /** history: used on this network; other: used only on another network; popular: the network's usual tags. */
  source: 'history' | 'other' | 'popular';
  from?: Platform;
}

const others = (p: Platform) => (['youtube', 'tiktok', 'instagram', 'facebook'] as const).filter((x) => x !== p);

export async function suggestHashtags(userId: string, platform: Platform, query: string, limit = 8): Promise<HashtagSuggestion[]> {
  const q = norm(query);
  const [{ tags }, ...rest] = await Promise.all([history(userId, platform), ...others(platform).map((p) => history(userId, p))]);
  const used: HashtagSuggestion[] = [...tags.values()].map((t) => ({ tag: t.tag, uses: t.uses, source: 'history' }));
  // Tags the owner uses on the other networks usually fit here too.
  const elsewhere = new Map<string, HashtagSuggestion>();
  others(platform).forEach((from, i) => {
    for (const [k, t] of rest[i]!.tags) {
      if (tags.has(k) || ONLY_HOME[from].test(k)) continue;
      const old = elsewhere.get(k);
      if (!old || old.uses < t.uses) elsewhere.set(k, { tag: t.tag, uses: t.uses, source: 'other', from });
    }
  });
  const popular: HashtagSuggestion[] = POPULAR[platform]
    .filter((t) => !tags.has(t) && !elsewhere.has(t))
    .map((tag) => ({ tag, uses: 0, source: 'popular' }));
  return [
    ...rank(used, q, (t) => [t.tag], (t) => t.uses),
    ...rank([...elsewhere.values()], q, (t) => [t.tag], (t) => t.uses),
    ...rank(popular, q, (t) => [t.tag], () => 0),
  ].slice(0, limit);
}

/** Tags that belong to one network's feed and mean nothing on the others. */
const ONLY_HOME: Record<Platform, RegExp> = {
  youtube: /^shorts/,
  tiktok: /^(fyp|foryou|foryoupage|fy|paravoce|pravoce|tiktok)/,
  instagram: /^(reels|instagram|insta)/,
  facebook: /^(facebook|fb)/,
};

export interface MentionSuggestion {
  handle: string;
  name: string | null;
  avatarUrl: string | null;
  followers: number | null;
  /** Confirmed on the network itself. */
  verified: boolean;
  uses: number;
  /** other: the creator's @ on another network (`from`); the @ here is not known yet. */
  source: 'directory' | 'history' | 'youtube' | 'instagram' | 'tiktok' | 'other';
  from?: Platform;
  /** The same creator's @ on the other networks, from the directory. */
  elsewhere: Partial<Record<Platform, string>>;
}

type Found = Omit<MentionSuggestion, 'uses' | 'elsewhere'>;

// Live lookups cost quota (YouTube: 100 units a search): keep answers for a while.
const LIVE_TTL_MS = 6 * 3600 * 1000;
const live = new Map<string, { at: number; items: Found[]; note: string | null }>();

const NAME: Record<Platform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' };
const HANDLE = /^[A-Za-z0-9._]{2,30}$/;

/** The network's own lookup, with a note saying why it found nothing (or could not look). */
async function liveLookup(
  userId: string,
  platform: Platform,
  q: string,
  directory: Array<{ handle: string; name: string }>,
): Promise<{ items: Found[]; note: string | null }> {
  if (q.length < (platform === 'youtube' ? 3 : 2)) return { items: [], note: null };
  if (platform === 'facebook') return { items: [], note: 'O Facebook não deixa apps procurarem perfis: use o @ que você já conhece.' };
  const key = `${userId}:${platform}:${q}`;
  const hit = live.get(key);
  if (hit && Date.now() - hit.at < LIVE_TTL_MS) return hit;
  let items: Found[] = [];
  let note: string | null = null;
  try {
    if (platform === 'youtube') {
      const account = await prisma.socialAccount.findFirst({ where: { userId, platform }, orderBy: { createdAt: 'asc' } });
      if (!account) return { items: [], note: 'Conecte uma conta do YouTube para buscar canais lá.' };
      items = (await searchChannels(await tokensFor(account), q)).map((c) => ({ ...c, verified: true, source: 'youtube' as const }));
    } else {
      // No search by name here: check the likely @ one by one.
      const candidates = new Map<string, string>();
      const push = (h: string | null | undefined) => {
        const v = (h ?? '').replace(/^@+/, '').replace(/\s+/g, '');
        if (HANDLE.test(v) && !candidates.has(v.toLowerCase())) candidates.set(v.toLowerCase(), v);
      };
      push(q);
      for (const d of directory) if (d.name.toLowerCase().includes(q) || d.handle.toLowerCase().includes(q)) push(d.handle);
      if (q.length >= 3) {
        const yt = await liveLookup(userId, 'youtube', q, directory);
        for (const c of yt.items.slice(0, 3)) {
          push(c.handle);
          push(c.name?.toLowerCase());
        }
      }
      const list = [...candidates.values()].slice(0, 6);
      if (platform === 'instagram') {
        const account = await prisma.socialAccount.findFirst({ where: { userId, platform }, orderBy: { createdAt: 'asc' } });
        if (!account) return { items: [], note: 'Conecte uma conta do Instagram para conferir perfis lá.' };
        const tokens = await tokensFor(account);
        const found = await Promise.all(list.map((h) => lookupUsername(tokens, account.externalId, h)));
        items = found.filter((u) => u !== null).map((u) => ({ ...u!, verified: true, source: 'instagram' as const }));
      } else {
        const found = await Promise.all(list.map((h) => lookupProfile(h)));
        items = found
          .filter((u) => u !== null)
          .map((u) => ({ handle: u!.handle, name: u!.name, avatarUrl: null, followers: null, verified: true, source: 'tiktok' as const }));
      }
      if (!items.length) {
        note =
          platform === 'instagram'
            ? 'O Instagram só confirma o @ exato de contas profissionais; nenhum perfil confirmado para isso.'
            : 'O TikTok só confirma o @ exato; nenhum perfil confirmado para isso.';
      }
    }
  } catch (err) {
    // Out of quota or a lapsed login: the local suggestions still work. Not cached.
    return { items: [], note: `Busca no ${NAME[platform]} indisponível: ${(err as Error).message}`.slice(0, 300) };
  }
  const answer = { at: Date.now(), items, note };
  if (live.size > 500) live.clear();
  live.set(key, answer);
  return answer;
}

export async function suggestMentions(
  userId: string,
  platform: Platform,
  query: string,
  limit = 8,
): Promise<{ mentions: MentionSuggestion[]; note: string | null }> {
  const q = norm(query);
  const [directory, { mentions }, ...rest] = await Promise.all([
    prisma.socialHandle.findMany({ where: { userId } }),
    history(userId, platform),
    ...others(platform).map((p) => history(userId, p)),
  ]);
  const found = await liveLookup(userId, platform, q, directory);
  const elsewhere = (name: string | null) => {
    if (!name) return {};
    const n = name.toLowerCase();
    return Object.fromEntries(directory.filter((d) => d.name.toLowerCase() === n && d.platform !== platform).map((d) => [d.platform, d.handle]));
  };
  const out = new Map<string, MentionSuggestion>();
  const add = (s: MentionSuggestion) => {
    const k = s.handle.toLowerCase();
    const old = out.get(k);
    // Keep what the directory knows, add what the network confirmed.
    out.set(k, old ? { ...s, ...old, uses: Math.max(old.uses, s.uses), verified: old.verified || s.verified, followers: old.followers ?? s.followers } : s);
  };
  for (const d of directory.filter((d) => d.platform === platform)) {
    add({
      handle: d.handle,
      name: d.name,
      avatarUrl: d.avatarUrl,
      followers: d.followers,
      verified: d.verified,
      uses: d.uses + (mentions.get(d.handle.toLowerCase())?.uses ?? 0),
      source: 'directory',
      elsewhere: elsewhere(d.name),
    });
  }
  for (const m of mentions.values()) {
    add({ handle: m.handle, name: null, avatarUrl: null, followers: null, verified: false, uses: m.uses, source: 'history', elsewhere: {} });
  }
  const local = rank([...out.values()], q, (s) => [s.handle, s.name ?? ''], (s) => s.uses);
  const known = new Set(local.map((s) => s.handle.toLowerCase()));
  for (const f of found.items) {
    const k = out.get(f.handle.toLowerCase());
    if (k) Object.assign(k, { verified: true, followers: k.followers ?? f.followers, avatarUrl: k.avatarUrl ?? f.avatarUrl, name: k.name ?? f.name });
  }
  const fresh: MentionSuggestion[] = found.items
    .filter((f) => !known.has(f.handle.toLowerCase()))
    .map((f) => ({ ...f, uses: 0, elsewhere: elsewhere(f.name) }));
  fresh.forEach((f) => known.add(f.handle.toLowerCase()));

  // Creators known only on the other networks: their @ there, to confirm here.
  const namesHere = new Set(directory.filter((d) => d.platform === platform).map((d) => d.name.toLowerCase()));
  // A creator who already has an @ here is not offered again under another network's @.
  directory.filter((d) => namesHere.has(d.name.toLowerCase())).forEach((d) => known.add(d.handle.toLowerCase()));
  const away: MentionSuggestion[] = [];
  for (const d of directory) {
    if (d.platform === platform || namesHere.has(d.name.toLowerCase()) || known.has(d.handle.toLowerCase())) continue;
    away.push({ handle: d.handle, name: d.name, avatarUrl: d.avatarUrl, followers: d.followers, verified: false, uses: d.uses, source: 'other', from: d.platform as Platform, elsewhere: elsewhere(d.name) });
    known.add(d.handle.toLowerCase());
  }
  others(platform).forEach((from, i) => {
    for (const m of rest[i]!.mentions.values()) {
      if (known.has(m.handle.toLowerCase())) continue;
      away.push({ handle: m.handle, name: null, avatarUrl: null, followers: null, verified: false, uses: m.uses, source: 'other', from, elsewhere: {} });
      known.add(m.handle.toLowerCase());
    }
  });
  const list = [...local, ...fresh, ...rank(away, q, (s) => [s.handle, s.name ?? ''], (s) => s.uses)].slice(0, limit);
  return { mentions: list, note: found.items.length ? null : found.note };
}

// --- Directory ----------------------------------------------------------------

export interface HandleInput {
  platform: Platform;
  handle: string;
  name: string;
  avatarUrl?: string | null;
  followers?: number | null;
  verified?: boolean;
}

export function listHandles(userId: string) {
  return prisma.socialHandle.findMany({ where: { userId }, orderBy: [{ name: 'asc' }, { platform: 'asc' }] });
}

/** Add or update a creator's @ on one network; picking a suggestion counts as a use. */
export async function saveHandle(userId: string, input: HandleInput, used = false) {
  const handle = input.handle.trim().replace(/^@+/, '');
  if (!/^[A-Za-z0-9._-]{1,60}$/.test(handle)) throw errors.validation('That is not a valid @.');
  const name = input.name.trim().slice(0, 100) || handle;
  const data = {
    name,
    ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
    ...(input.followers !== undefined ? { followers: input.followers } : {}),
    ...(input.verified ? { verified: true } : {}),
    ...(used ? { uses: { increment: 1 }, lastUsedAt: new Date() } : {}),
  };
  return prisma.socialHandle.upsert({
    where: { userId_platform_handle: { userId, platform: input.platform, handle } },
    create: { userId, platform: input.platform, handle, ...data, uses: used ? 1 : 0, lastUsedAt: used ? new Date() : null },
    update: data,
  });
}

export async function deleteHandle(userId: string, id: string) {
  const { count } = await prisma.socialHandle.deleteMany({ where: { id, userId } });
  if (!count) throw errors.notFound('Handle');
}
