/** Competitors: the arithmetic behind "took off", what is read from each network, and how a pass keeps it. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { addDay, addReading, checkTitle, gainedIn, insights, rate, terms, tookOff, usualViews, viewsPerHour, weigh, words } from '@/lib/rivals/math';
import type { RivalVideoRow } from '@/lib/rivals/types';
import { fetchPicture, parseProfile, readRival, tiktokVideo } from '@/rivals/read';
import { captionLines } from '@/rivals/study';
import { TOOLS } from '@/services/mcp';
import { needsYes, pickTools } from '@/agent/tools';

const NOW = new Date('2026-12-25T12:00:00Z');
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
const video = (o: Partial<RivalVideoRow> = {}): RivalVideoRow => ({ videoId: 'v', url: 'u', title: 'Título', tags: [], thumbnailUrl: null, publishedAt: ago(200), durationSec: 30, views: 1000, likes: null, comments: null, shares: null, reads: [], ...o });
const WHO = { id: 'r', name: 'Canal', platform: 'youtube' as const };

describe('the arithmetic', () => {
  it('takes the settled videos as the usual, and says nothing with too few', () => {
    expect(usualViews([video({ views: 100 }), video({ views: 200 }), video({ views: 300 })], NOW)).toBeNull();
    const settled = [100, 200, 300, 400].map((views) => video({ views }));
    expect(usualViews([...settled, video({ views: 1, publishedAt: ago(2) }), video({ views: null })], NOW)).toBe(250);
  });

  it('counts views per hour over the last day, not since the video was born', () => {
    const reads = [{ at: ago(60), views: 0 }, { at: ago(24), views: 1000 }, { at: ago(12), views: 1500 }, { at: ago(0), views: 3400 }];
    expect(viewsPerHour(video({ reads, views: 3400 }), NOW)).toBe(100);
    expect(viewsPerHour(video({ publishedAt: ago(10), views: 500 }), NOW)).toBe(50);
    // An old video read once: nobody knows its pace now.
    expect(viewsPerHour(video({ publishedAt: ago(500), reads: [{ at: ago(0), views: 1000 }] }), NOW)).toBeNull();
  });

  it('keeps few readings, one a day of history, and gains only from two days on', () => {
    let reads = addReading([], 5, new Date(ago(2)));
    reads = addReading(reads, null, NOW);
    expect(addReading(reads, 9, new Date(ago(1.5)))).toEqual([{ at: ago(1.5), views: 9 }]);
    expect(addReading(reads, 9, NOW)).toHaveLength(2);
    const day = (d: string, followers: number | null) => ({ day: d, followers, views: null, videos: null });
    const h = addDay(addDay([day('2026-12-20', 100)], day('2026-12-24', 150)), day('2026-12-24', 160));
    expect(h).toHaveLength(2);
    expect(gainedIn(h, 'followers', 30, NOW)).toBe(60);
    expect(gainedIn(h, 'followers', 3, NOW)).toBeNull();
    expect(gainedIn(h, 'views', 30, NOW)).toBeNull();
  });

  it('calls out a new video far above its channel, and nothing else', () => {
    const hot = rate(video({ views: 30_000, publishedAt: ago(20) }), 5000, WHO, NOW);
    expect(hot.outlier).toBe(6);
    expect(tookOff(hot, NOW)).toBe(true);
    expect(tookOff({ ...hot, publishedAt: ago(24 * 20) }, NOW)).toBe(false);
    expect(tookOff({ ...hot, views: 900 }, NOW)).toBe(false);
    expect(tookOff({ ...hot, outlier: null }, NOW)).toBe(false);
  });
});

describe('what the winners share', () => {
  it('finds the words and pairs that pull, without filler or hashtags', () => {
    expect(terms('O PADRE expulsou um demônio na igreja #cortes')).toEqual(['padre', 'expulsou', 'demonio', 'igreja', 'padre expulsou']);
    const list = [['Padre conta tudo', 4], ['O padre e o demônio', 3], ['Carro velho', 0.5], ['Carro novo', 0.7], ['Só uma vez', 9]].map(([title, outlier]) => ({ title: title as string, outlier: outlier as number }));
    expect(words(list).map((w) => w.label)).toEqual(['padre']);
  });

  it('speaks Portuguese and compares each channel with itself', () => {
    const list = [1, 2, 3, 4].flatMap((n) => [rate(video({ videoId: `a${n}`, durationSec: 20, views: 100 }), 100, WHO, NOW), rate(video({ videoId: `b${n}`, durationSec: 100, views: 900_000 }), 900_000, { ...WHO, id: 'big' }, NOW)]);
    const i = insights(list);
    expect(i.durations.map((d) => [d.label, d.againstUsual])).toEqual(expect.arrayContaining([['15 a 30 s', 1], ['90 s ou mais', 1]]));
    expect(i.weekdays[0]!.label).toMatch(/Segunda|Terça|Quarta|Quinta|Sexta|Sábado|Domingo/);
  });

  it('grades a title by what it lacks', () => {
    const good = checkTitle('Por que o padre Pedro nunca mais voltou para casa?', [{ label: 'padre', videos: 5, againstUsual: 3, weak: false }]);
    expect(good.score).toBe(100);
    const bad = checkTitle('VEJA!!');
    expect(bad.score).toBeLessThan(30);
    expect(bad.checks.some((c) => !c.ok && /Curto/.test(c.text))).toBe(true);
    expect(checkTitle('ELE FALOU TUDO SOBRE A VIDA').checks.find((c) => /mai[uú]sculas/.test(c.text))?.ok).toBe(false);
  });

  it('sees room where small channels win', () => {
    const f = (subscribers: number, viewsPerDay: number) => ({ videoId: 'v', url: '', title: '', thumbnailUrl: null, channel: '', channelId: '', subscribers, views: 1, publishedAt: ago(1), durationSec: 1, viewsPerDay, viewsPerSubscriber: null });
    const small = weigh([f(2000, 20_000), f(5000, 10_000), f(900, 30_000)]);
    const big = weigh([f(5e6, 20_000), f(4e6, 10_000), f(9e6, 30_000)]);
    expect(small.demand).toBe(big.demand);
    expect(small.opportunity).toBeGreaterThan(big.opportunity + 20);
    expect(weigh([])).toMatchObject({ demand: 0, opportunity: 0, medianViewsPerDay: null });
  });
});

describe('reading a profile', () => {
  it('understands links and @ names, and nothing that is not a profile', () => {
    expect(parseProfile('https://www.youtube.com/@podcast3irmaos/shorts')).toEqual({ platform: 'youtube', handle: 'podcast3irmaos' });
    expect(parseProfile('tiktok.com/@some.one?lang=pt')).toEqual({ platform: 'tiktok', handle: 'some.one' });
    expect(parseProfile('https://instagram.com/some_one/')).toEqual({ platform: 'instagram', handle: 'some_one' });
    expect(parseProfile('@some_one', 'instagram')).toEqual({ platform: 'instagram', handle: 'some_one' });
    for (const bad of ['@some_one', 'https://instagram.com/reel/abc', 'https://evil.com/@x', 'https://youtube.com/watch?v=abc']) expect(parseProfile(bad)).toBeNull();
    // Would otherwise write its own field list into the Instagram request.
    expect(parseProfile('x){followers_count},id,(y', 'instagram')).toBeNull();
  });

  it('reads a TikTok entry, leaving what it does not say unknown', () => {
    const v = tiktokVideo({ id: 7, description: 'Olha isso #Padre\nresto', timestamp: 1766600000, view_count: 10, thumbnails: [{ id: 'dynamicCover', url: 'd' }, { id: 'cover', url: 'c' }] }, 'x');
    expect(v).toMatchObject({ videoId: '7', title: 'Olha isso #Padre', tags: ['padre'], thumbnailUrl: 'c', views: 10, likes: null, durationSec: null });
  });

  it('reads captions of both kinds without rolling repeats', () => {
    expect(captionLines(JSON.stringify({ events: [{ tStartMs: 0 }, { tStartMs: 1200, segs: [{ utf8: 'oi ' }, { utf8: 'gente' }] }, { tStartMs: 1300, segs: [{ utf8: '\n' }] }] }), 'json3')).toEqual([{ at: 1.2, text: 'oi gente' }]);
    expect(captionLines('WEBVTT\n\n00:01.500 --> 00:02.000\noi <c>gente</c>\n\n00:00:02.000 --> 00:00:03.000\noi gente\n\n01:00:03.000 --> 01:00:04.000\ntchau', 'vtt')).toEqual([{ at: 1.5, text: 'oi gente' }, { at: 3603, text: 'tchau' }]);
  });
});

describe('the networks', () => {
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const login = { tokens: { accessToken: 't' }, externalId: '99' };
  const fetched = vi.fn();
  beforeEach(() => { fetched.mockReset(); vi.stubGlobal('fetch', fetched); });

  it('reads a YouTube channel through its uploads list', async () => {
    fetched.mockImplementation(async (u: string | URL) => {
      const url = new URL(String(u));
      if (url.pathname.endsWith('/channels')) return answer({ items: [{ id: `UC${'a'.repeat(22)}`, snippet: { title: 'Canal', customUrl: '@canal' }, statistics: { viewCount: '900', subscriberCount: '10', hiddenSubscriberCount: true, videoCount: '2' } }] });
      if (url.pathname.endsWith('/playlistItems')) { expect(url.searchParams.get('playlistId')).toBe(`UU${'a'.repeat(22)}`); return answer({ items: [{ contentDetails: { videoId: 'x1' } }] }); }
      return answer({ items: [{ id: 'x1', snippet: { title: 'Um #tema', publishedAt: ago(5) }, contentDetails: { duration: 'PT42S' }, statistics: { viewCount: '7' } }] });
    });
    const r = await readRival('youtube', 'canal', login);
    expect(r.channel).toMatchObject({ handle: 'canal', followers: null, totalViews: 900 });
    expect(r.videos).toEqual([expect.objectContaining({ url: 'https://www.youtube.com/shorts/x1', durationSec: 42, views: 7, likes: null, tags: ['tema'] })]);
  });

  it('asks Instagram again without the fields it refuses, and explains a personal account', async () => {
    fetched.mockImplementation(async (u: string | URL) => {
      const fields = new URL(String(u)).searchParams.get('fields') ?? '';
      return fields.includes('view_count') ? answer({ error: { message: 'Tried accessing nonexisting field (thumbnail_url)', code: 100 } }, 400)
        : answer({ business_discovery: { username: 'Abc', followers_count: 5, media: { data: [{ id: '1', media_type: 'VIDEO', caption: 'Oi' }, { id: '2', media_type: 'IMAGE' }] } } });
    });
    const r = await readRival('instagram', 'abc', login);
    expect(r.channel).toMatchObject({ externalId: 'abc', followers: 5 });
    expect(r.videos).toHaveLength(1);
    expect(r.videos[0]).toMatchObject({ views: null, title: 'Oi' });
    fetched.mockImplementation(async () => answer({ error: { message: 'Invalid user id', error_user_msg: 'Cannot find User with username', code: 110 } }, 400));
    await expect(readRival('instagram', 'abc', login)).rejects.toThrow(/Comercial ou Criador/);
  });

  it('fetches pictures only from the platforms', async () => {
    for (const bad of [null, 'http://i.ytimg.com/a.jpg', 'https://192.168.0.1/a.jpg', 'https://ytimg.com.evil.com/a.jpg', 'https://xytimg.com/a.jpg']) expect(await fetchPicture(bad)).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockResolvedValue(new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }));
    expect(await fetchPicture('https://i.ytimg.com/a.jpg')).toBeNull();
  });
});

describe('the tools', () => {
  it('gives Claude the whole set, once each', () => {
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(['get_rival_brief', 'get_rivals_guide', 'search_my_transcripts', 'list_rivals', 'list_rival_videos', 'get_rival', 'compare_rivals', 'get_rival_video', 'get_rival_transcript', 'get_rival_comments', 'view_rival_covers', 'get_rival_heatmap', 'get_rival_patterns', 'search_keyword', 'compare_titles', 'find_rival_channels', 'add_rival', 'update_rival', 'remove_rival', 'refresh_rivals']));
  });

  it('lets Lumi look, and asks before she changes the list', () => {
    expect(pickTools('o que emplacou nos concorrentes?')).toContain('list_rival_videos');
    expect(needsYes('find_rival_channels', {})).toBe(false);
    for (const t of ['add_rival', 'remove_rival', 'update_rival']) expect(needsYes(t, {})).toBe(true);
  });
});
