/** The bed that fits a moment, and the credit its licence asks for. */
import { describe, expect, it } from 'vitest';
import catalog from '@/data/music-catalog.json';
import { MOOD_KEYS, isMood, moodFor, pickTrack, withCredit } from '@/lib/music-moods';

describe('the mood of a clip', () => {
  it('comes from what is said before the kind of moment', () => {
    expect(moodFor('story', 'Ela foi presa, a polícia achou o crime')).toBe('mystery');
    expect(moodFor('story', 'Meu pai faleceu no hospital e eu chorei')).toBe('sad');
    expect(moodFor('insight', 'Acorde cedo e leia')).toBe('inspiring');
    expect(moodFor('hype', 'vamos!')).toBe('energy');
  });
  it('keeps a joke a joke', () => expect(moodFor('funny', 'aí a polícia chegou kkk')).toBe('funny'));
  it('falls back to suspense', () => {
    expect(moodFor(null, 'e aí ele falou aquilo')).toBe('suspense');
    // "Utilidade" is not the ICU, and one stray word is not a subject.
    expect(moodFor(null, 'qual a utilidade disso no hospital')).toBe('suspense');
  });
});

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
