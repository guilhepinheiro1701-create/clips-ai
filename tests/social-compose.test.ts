/** Writing posts per network: suggestions, limits and carrying a caption to another network. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './stubs/fake-prisma';

vi.mock('@/lib/db', async () => ({ prisma: (await import('./stubs/fake-prisma')).prisma }));
// TikTok's profile check is a network call: only @creator.tt "exists" here.
vi.mock('@/social/tiktok', async (real) => ({
  ...(await real<typeof import('@/social/tiktok')>()),
  lookupProfile: async (h: string) => (h === 'creator.tt' ? { handle: 'creator.tt', name: 'Creator' } : null),
}));

import { carry, checks, type HandleRow } from '@/features/review/compose';
import { suggestHashtags, suggestMentions } from '@/social/suggest';

const USER = 'user-1';

beforeEach(() => {
  db.tables = {
    socialAccount: [],
    socialPost: [
      { id: 'p1', userId: USER, platform: 'youtube', title: 'T', caption: 'com @OsAculturados', hashtags: ['aculturados', 'shorts'] },
      { id: 'p2', userId: USER, platform: 'youtube', title: 'T', caption: '#aculturados de novo', hashtags: [] },
      { id: 'p3', userId: USER, platform: 'tiktok', title: '', caption: 'oi @aculturados.tt', hashtags: ['fyp'] },
    ],
    reviewItem: [],
    socialHandle: [
      { id: 'h1', userId: USER, platform: 'youtube', handle: 'OsAculturados', name: 'Aculturados', avatarUrl: null, followers: 435000, verified: true, uses: 2 },
      { id: 'h2', userId: USER, platform: 'tiktok', handle: 'aculturados.tt', name: 'Aculturados', avatarUrl: null, followers: null, verified: false, uses: 0 },
    ],
  };
});

describe('suggestions per network', () => {
  it('ranks the owner’s hashtags on that network first, then the network’s usual ones', async () => {
    const yt = await suggestHashtags(USER, 'youtube', '');
    expect(yt[0]).toMatchObject({ tag: 'aculturados', uses: 2, source: 'history' });
    expect((await suggestHashtags(USER, 'youtube', '#sho')).map((s) => s.tag)).toEqual(['shorts', 'shortsfeed', 'shortsviral', 'shortsvideo']);
    expect((await suggestHashtags(USER, 'tiktok', 'f')).map((s) => s.tag)).toContain('fyp');
  });

  it('suggests the creator’s @ on the network being written for, with the other networks’ @', async () => {
    const { mentions: yt } = await suggestMentions(USER, 'youtube', '@acul');
    expect(yt[0]).toMatchObject({ handle: 'OsAculturados', name: 'Aculturados', verified: true, elsewhere: { tiktok: 'aculturados.tt' } });
    const tt = await suggestMentions(USER, 'tiktok', 'acul');
    expect(tt.mentions.map((s) => s.handle)).toEqual(['aculturados.tt']);
    expect(tt.note).toMatch(/TikTok só confirma/);
    // The @ typed is checked on TikTok itself.
    const live = await suggestMentions(USER, 'tiktok', 'creator.tt');
    expect(live.mentions[0]).toMatchObject({ handle: 'creator.tt', name: 'Creator', verified: true, source: 'tiktok' });
  });

  it('falls back to what the owner uses on the other networks, labelled with where', async () => {
    const ig = await suggestMentions(USER, 'instagram', 'acul');
    expect(ig.mentions[0]).toMatchObject({ handle: 'OsAculturados', source: 'other', from: 'youtube' });
    const tags = await suggestHashtags(USER, 'instagram', 'acu');
    expect(tags[0]).toMatchObject({ tag: 'aculturados', source: 'other', from: 'youtube' });
    // A network's own feed tag does not travel.
    expect((await suggestHashtags(USER, 'instagram', 'fy')).some((t) => t.tag === 'fyp')).toBe(false);
  });
});

describe('each network’s rules', () => {
  it('flags what the network would refuse or ignore', () => {
    const many = Array.from({ length: 16 }, (_, i) => `t${i}`);
    expect(checks('youtube', { title: '', caption: '', hashtags: many }).map((c) => c.text).join(' ')).toMatch(/título.*15/s);
    expect(checks('instagram', { title: '', caption: 'x', hashtags: Array.from({ length: 31 }, (_, i) => `t${i}`) })[0]!.text).toMatch(/30/);
    expect(checks('tiktok', { title: '', caption: 'x'.repeat(2300), hashtags: [] })[0]!.level).toBe('error');
  });
});

describe('carrying a caption to another network', () => {
  it('swaps each @ for the same creator’s @ there and the network’s own hashtags', () => {
    const { draft, unknown } = carry(
      'youtube',
      'tiktok',
      { title: 'Título', caption: 'Corte do @OsAculturados com @alguem', hashtags: ['shorts', 'aculturados'] },
      db.tables.socialHandle as unknown as HandleRow[],
    );
    expect(draft.caption).toBe('Corte do @aculturados.tt com @alguem');
    expect(draft.hashtags).toEqual(['fyp', 'aculturados']);
    expect(unknown).toEqual(['alguem']);
  });
});
