import { describe, expect, it } from 'vitest';
import { plainWords } from '@/lib/clean-text';

describe('plainWords', () => {
  it('leaves ordinary words alone', () => {
    for (const s of ['Ele vale 80 milhões?', '[AO VIVO] Lumo canta', '"Vai chegar o dia"', '', 'Linha 1\nLinha 2']) expect(plainWords(s)).toBe(s);
  });
  it('takes the words out of JSON a model answered with, whole or cut off', () => {
    expect(plainWords('{"title":"T","hook":"Ele disse \\"não\\" pra Globo"}')).toBe('Ele disse "não" pra Globo');
    expect(plainWords('```json\n{"hook": "Olha isso aq')).toBe('Olha isso aq');
    expect(plainWords('{"title":"O título","hook":"G"}', 'title')).toBe('O título');
    expect(plainWords('[{"start": 12.5, "score": 80}]')).toBe('');
  });
  it('drops broken letters', () => {
    expect(plainWords('Posi\uFFFD\uFFFDo do Brasil')).toBe('Posio do Brasil');
  });
});
