import { describe, expect, it } from 'vitest';
import { cleanPoll, pollAttachment, withPollLine } from '@/lib/poll';
import { reviewTextsSchema } from '@/app/api/review/schema';

describe('the poll of a post', () => {
  it('takes two to four different options, each within the limit', () => {
    expect(cleanPoll([' Sim ', 'Não', 'Sim', ''])).toEqual(['Sim', 'Não']);
    expect(cleanPoll(['Só uma'])).toEqual([]);
    expect(cleanPoll('Sim')).toEqual([]);
    expect(cleanPoll(['a', 'b', 'c', 'd', 'e'])).toHaveLength(4);
    expect(pollAttachment(['x'.repeat(25), 'y'.repeat(25), 'z'.repeat(25), 'w'.repeat(25)]).length).toBeLessThanOrEqual(200);
  });

  it('asks in words where there is no poll, before the credit of a song', () => {
    expect(withPollLine('Quem foi maior?', ['Salah', "Eto'o"])).toBe("Quem foi maior?\nComenta aí: Salah ou Eto'o?");
    expect(withPollLine('Qual?\n\nMúsica: X', ['A', 'B', 'C'])).toBe('Qual?\nComenta aí: A, B ou C?\n\nMúsica: X');
    expect(withPollLine('Sem enquete', [])).toBe('Sem enquete');
  });

  it('refuses an option that would be cut, and keeps the words for Facebook', () => {
    const text = { title: '', caption: 'c', hashtags: [] };
    expect(reviewTextsSchema.safeParse({ instagram: { ...text, poll: ['x'.repeat(26), 'b'] } }).success).toBe(false);
    expect(reviewTextsSchema.safeParse({ instagram: { ...text, poll: ['a'] } }).success).toBe(false);
    expect(reviewTextsSchema.parse({ facebook: { ...text, poll: ['a', 'b'] } }).facebook?.poll).toEqual(['a', 'b']);
  });
});
