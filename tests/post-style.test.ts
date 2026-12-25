/** A post's text in the pattern of the most viewed clips on Viewx. */
import { describe, expect, it } from 'vitest';
import { generateDescription, generateHashtags } from '@/ai/metadata';
import { titleWithTags, winningPost, winningTags } from '@/lib/post-style';

const IRMAOS = { hashtag: '#podcast3irmaos', mentions: ['@podcast3irmaos'] };
const TRI = { hashtag: '#canaltri', mentions: ['@canaltrioficial', '@canaltri'] };

describe('hashtags', () => {
  it('start with the campaign, then the subject, one feed tag last', () => {
    expect(winningTags(['fyp', '#Neymar', 'viral', 'clips', 'neymar', 'paquetá'], TRI)).toEqual(['canaltri', 'Neymar', 'paquetá', 'fyp']);
    expect(winningTags(['a', 'b', 'c', 'd', 'e', 'f', 'reels'], TRI)).toEqual(['canaltri', 'a', 'b', 'c', 'reels']);
    expect(winningTags(['podcast3irmãos'], IRMAOS)).toEqual(['podcast3irmaos']);
  });
});

describe('a YouTube title', () => {
  it('carries up to three tags, whole, inside 100 characters', () => {
    expect(titleWithTags('Paquetá mandou a real!', ['canaltri', 'neymar', 'paqueta', 'futebol', 'shorts'])).toBe('Paquetá mandou a real! #canaltri #neymar #paqueta');
    const long = titleWithTags('x'.repeat(85), ['canaltri', 'neymar']);
    expect(long).toBe(`${'x'.repeat(85)} #canaltri`);
    expect(titleWithTags('Já tem #lumo', ['lumo', 'bmw'])).toBe('Já tem #lumo');
    expect(titleWithTags('', ['lumo'])).toBe('');
  });
});

describe('a proposed post', () => {
  const text = { title: 'Lula explica foguete', caption: 'Você sabia?\n\nMúsica: "X"', hashtags: ['lula'], privacy: 'public' };
  it('keeps what else it carries, and names the campaign where its @ is known', () => {
    expect(winningPost('youtube', text, IRMAOS)).toEqual({ title: 'Lula explica foguete #podcast3irmaos #lula', caption: text.caption, hashtags: ['podcast3irmaos', 'lula'], privacy: 'public' });
    expect(winningPost('instagram', text, IRMAOS).caption).toBe('Você sabia? @podcast3irmaos\n\nMúsica: "X"');
    expect(winningPost('tiktok', text, IRMAOS).caption).toBe(text.caption);
    // Each network has its own @ here: only the writer knows which.
    expect(winningPost('instagram', text, TRI).caption).toBe(text.caption);
  });
  it('uses the title when there is no caption, except on YouTube', () => {
    expect(winningPost('tiktok', { title: 'Oi', caption: '', hashtags: [] }).caption).toBe('Oi');
    expect(winningPost('youtube', { title: 'Oi', caption: '', hashtags: [] }).caption).toBe('');
  });
});

describe('without an AI', () => {
  const said = 'Aí o Neymar chegou no vestiário. Todo mundo olhou para o Neymar e ninguém falou nada. Quem teria coragem?';
  it('tags who is named, in Portuguese, and writes one short line', () => {
    const tags = generateHashtags(said, 'podcast');
    expect(tags[0]).toBe('#neymar');
    expect(tags.length).toBeLessThanOrEqual(5);
    expect(tags).toContain('#cortes');
    expect(tags.join()).not.toMatch(/talkshow|podcastclips/);
    expect(generateDescription(said)).toBe('Quem teria coragem?');
  });
});
