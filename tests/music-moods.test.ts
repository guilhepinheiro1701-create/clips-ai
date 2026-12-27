/** The bed that fits a moment, and the credit its licence asks for. */
import { describe, expect, it } from 'vitest';
import catalog from '@/data/music-catalog.json';
import { MOOD_KEYS, TENSION_BEDS, isMood, pickTension, pickTrack, withCredit } from '@/lib/music-moods';

describe('the track', () => {
  const tracks = [{ id: 'a', moods: ['suspense'] }, { id: 'b', moods: ['suspense', 'mystery'] }, { id: 'c', moods: ['funny'] }];
  it('is the same for the same clip, and not the one just used', () => {
    expect(pickTrack(tracks, 'suspense', 'x')).toEqual(pickTrack(tracks, 'suspense', 'x'));
    expect(pickTrack(tracks, 'suspense', 'x', ['a'])!.id).toBe('b');
    expect(pickTrack(tracks, 'funny', 'x', ['c'])!.id).toBe('c');
  });
  it('is a beat three times in four when the mood has one, and something else when it was just used', () => {
    const mixed = [...['a', 'b', 'c', 'd'].map((id) => ({ id, moods: ['suspense'] })), { id: 'k', moods: ['beat', 'suspense'] }, { id: 'l', moods: ['beat', 'suspense'] }];
    const picks = Array.from({ length: 400 }, (_, i) => pickTrack(mixed, 'suspense', `clip${i}`)!.id);
    const beats = picks.filter((p) => p === 'k' || p === 'l').length / 400;
    expect(beats).toBeGreaterThan(0.7);
    expect(beats).toBeLessThan(0.95);
    expect(new Set(picks).size).toBe(6);
    expect(['a', 'b', 'c', 'd']).toContain(pickTrack(mixed, 'suspense', 'x', ['k', 'l'])!.id);
  });
  it('comes from a near mood when its own is empty, never from a wrong one', () => {
    expect(pickTrack(tracks, 'horror', 'x')!.id).toBe('b');
    expect(pickTrack(tracks, 'epic', 'x')).toBeNull();
  });
});

describe('the bed under every clip', () => {
  it('is one of the tension beds, even when a beat is there', () => {
    const list = (catalog as Array<{ key: string; name: string; artist: string; moods: string[] }>).map((t) => ({ id: t.key, name: `${t.name} · ${t.artist}`, moods: t.moods }));
    const picks = Array.from({ length: 200 }, (_, i) => pickTension(list, `clip${i}`)!.name.split(' · ')[0]);
    expect(new Set(picks)).toEqual(new Set(TENSION_BEDS));
  });
  it('falls back to any suspense track', () => expect(pickTension([{ id: 'a', name: 'X', moods: ['suspense'] }], 'x')!.id).toBe('a'));
});

describe('credits', () => {
  it('go in once', () => {
    const once = withCredit('Legenda', 'Música: X');
    expect(once).toBe('Legenda\n\nMúsica: X');
    expect(withCredit(once, 'Música: X')).toBe(once);
    expect(withCredit('Legenda', '')).toBe('Legenda');
  });
});

describe('the catalogue', () => {
  it('names a licence, a source and known moods for every track', () => {
    const list = catalog as Array<{ key: string; url: string; moods: string[]; license: string; credit: string; name: string }>;
    expect(new Set(list.map((t) => t.key)).size).toBe(list.length);
    for (const t of list) {
      expect(t.url, t.key).toMatch(/^https:\/\//);
      expect(t.moods.length && t.moods.every(isMood), t.key).toBeTruthy();
      expect(t.license, t.key).toBeTruthy();
      if (/CC BY/.test(t.license)) expect(t.credit, t.key).toContain(t.name);
    }
    if (list.length) for (const m of MOOD_KEYS) expect(list.filter((t) => t.moods.includes(m)).length, m).toBeGreaterThan(2);
  });
});
