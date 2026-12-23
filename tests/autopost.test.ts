/** Posting modes: which times clips get. */
import { describe, expect, it } from 'vitest';
import { AUTOPOST_DEFAULTS, assign, brDay, cleanAutopost, type Candidate } from '@/lib/autopost';

const now = Date.parse('2026-12-23T10:00:00-03:00');
const at = (s: string) => Date.parse(`${s}:00-03:00`);
const clip = (clipId: string, group = clipId, platforms: Candidate['platforms'] = ['instagram']): Candidate => ({ clipId, group, platforms });
const s = { times: ['12:00', '18:00'], platforms: ['instagram' as const] };
const say = (r: ReturnType<typeof assign>) => r.map((x) => `${x.clipId} ${new Date(x.at - 3 * 3600_000).toISOString().slice(5, 16)}`);

describe('posting times', () => {
  it('fills the next times in order', () => expect(say(assign([clip('a'), clip('b'), clip('c')], [], s, now))).toEqual(['a 12-23T12:00', 'b 12-23T18:00', 'c 12-24T12:00']));
  it('leaves the owner half an hour to look', () => expect(say(assign([clip('a')], [], s, at('2026-12-23T11:45')))).toEqual(['a 12-23T18:00']));
  it('goes around what is already scheduled, and counts it in the day', () => {
    expect(say(assign([clip('a')], [{ platform: 'instagram', at: at('2026-12-23T12:20') }], s, now))).toEqual(['a 12-23T18:00']);
    expect(say(assign([clip('a')], [{ platform: 'instagram', at: at('2026-12-23T09:00') }, { platform: 'instagram', at: at('2026-12-23T15:00') }], s, now))).toEqual(['a 12-24T12:00']);
    expect(say(assign([clip('a')], [{ platform: 'youtube', at: at('2026-12-23T12:00') }], s, now))).toEqual(['a 12-23T12:00']);
  });
  it('alternates sources while it can', () => expect(say(assign([clip('a', 'x'), clip('b', 'x'), clip('c', 'y')], [], s, now)).map((x) => x[0])).toEqual(['a', 'c', 'b']));
  it('stops at the end of the week and at the network limit', () => {
    const many = Array.from({ length: 200 }, (_, i) => clip(`c${i}`, `g${i}`, ['youtube']));
    const r = assign(many, [], { times: ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00', '22:00'], platforms: ['youtube'] }, now);
    const days = new Map<string, number>();
    r.forEach((x) => days.set(brDay(x.at), (days.get(brDay(x.at)) ?? 0) + 1));
    expect(Math.max(...days.values())).toBe(6);
    expect(days.size).toBe(8);
    expect(new Set(r.map((x) => x.clipId)).size).toBe(r.length);
  });
});

describe('settings', () => {
  it('starts with only the owner posting', () => expect(cleanAutopost(null)).toEqual(AUTOPOST_DEFAULTS));
  it('drops what makes no sense', () => expect(cleanAutopost({ mode: 'wild' as never, times: ['25:00', '18:00', '09:30', '18:00'], minScore: 400, platforms: ['orkut' as never, 'tiktok'] })).toMatchObject({ mode: 'manual', times: ['09:30', '18:00'], minScore: 100, platforms: ['tiktok'] }));
});
