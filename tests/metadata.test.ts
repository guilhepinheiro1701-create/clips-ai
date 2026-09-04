import { describe, expect, it } from 'vitest';
import {
  buildDocumentFrequency,
  generateHashtags,
  generateHook,
  generateMetadata,
  generateReason,
  generateTitle,
  pickHeadlineSentence,
} from '@/ai/metadata';
import { contentWords, extractKeywords, textSimilarity } from '@/ai/linguistics';

const TRANSCRIPT =
  'Everybody wants a formula. There is no formula. There is only a series of experiments you are too scared to run. ' +
  'We raised our price four times in eighteen months, and every single time I was certain it would kill us. ' +
  'Revenue went up every time. Churn did not move.';

describe('generateTitle', () => {
  it('never ends on a dangling fragment', () => {
    const title = generateTitle(TRANSCRIPT);
    expect(title.length).toBeGreaterThan(0);
    // A clause-boundary cut, or a clean sentence — not a mid-phrase ellipsis
    // following a preposition or article.
    expect(title).not.toMatch(/\b(a|an|the|to|of|in|on|for|with|too|are|is)\s*…$/i);
  });

  it('strips leading discourse markers', () => {
    expect(generateTitle('So basically the whole thing changed how we price.')).not.toMatch(/^so\b/i);
    expect(generateTitle('And then everything fell apart completely.')).not.toMatch(/^and\b/i);
  });

  it('keeps a question intact and unchanged in case', () => {
    const title = generateTitle('Why does nobody talk about churn?');
    expect(title.endsWith('?')).toBe(true);
  });

  it('is bounded in length', () => {
    expect(generateTitle(TRANSCRIPT).length).toBeLessThanOrEqual(84);
  });

  it('handles empty input without throwing', () => {
    expect(generateTitle('')).toBe('Untitled clip');
    expect(generateTitle('   ')).toBe('Untitled clip');
  });

  it('derives the title from the actual content', () => {
    const title = generateTitle(TRANSCRIPT).toLowerCase();
    const words = contentWords(TRANSCRIPT);
    expect(words.some((w) => title.includes(w))).toBe(true);
  });
});

describe('generateHashtags', () => {
  it('excludes function words', () => {
    const tags = generateHashtags(TRANSCRIPT, 'podcast');
    const junk = ['#there', '#every', '#most', '#time', '#thing', '#really', '#actually'];
    for (const bad of junk) {
      expect(tags, `${bad} should not be a hashtag`).not.toContain(bad);
    }
  });

  it('always returns tags, padding from the focus set', () => {
    const tags = generateHashtags('uh um yeah so like', 'podcast');
    expect(tags.length).toBeGreaterThan(0);
    expect(tags.every((t) => t.startsWith('#'))).toBe(true);
  });

  it('respects the limit and emits no duplicates', () => {
    const tags = generateHashtags(TRANSCRIPT, 'auto', 5);
    expect(tags).toHaveLength(5);
    expect(new Set(tags).size).toBe(5);
  });
});

describe('extractKeywords', () => {
  it('returns content-bearing words only', () => {
    const keywords = extractKeywords(TRANSCRIPT, 8);
    expect(keywords.length).toBeGreaterThan(0);
    for (const junk of ['there', 'every', 'time', 'most', 'the', 'was']) {
      expect(keywords, `"${junk}" is a function word`).not.toContain(junk);
    }
  });

  it('down-weights words common across the whole video', () => {
    const docs = ['pricing pricing pricing churn', 'pricing revenue', 'pricing hiring'];
    const df = buildDocumentFrequency(docs);
    const keywords = extractKeywords('pricing churn churn', 3, df, docs.length);
    // "churn" is rarer across documents, so it should outrank "pricing".
    expect(keywords[0]).toBe('churn');
  });

  it('returns nothing for text with no content words', () => {
    expect(extractKeywords('the and or but', 5)).toEqual([]);
  });
});

describe('pickHeadlineSentence', () => {
  it('prefers a substantive sentence over a fragment', () => {
    const picked = pickHeadlineSentence('Yeah. Right. The entire pricing model was wrong from day one.');
    expect(picked).toContain('pricing model');
  });

  it('falls back gracefully when there are no sentence marks', () => {
    expect(pickHeadlineSentence('no punctuation at all in this text here')).toBeTruthy();
  });
});

describe('generateHook', () => {
  it('takes the opening line and bounds it', () => {
    const hook = generateHook(TRANSCRIPT);
    expect(hook.startsWith('Everybody wants')).toBe(true);
    expect(hook.split(/\s+/).length).toBeLessThanOrEqual(17);
  });
});

describe('generateReason', () => {
  it('names the score and the strengths', () => {
    const reason = generateReason({
      score: { total: 87, factors: {} as never, highlights: ['Strong hook', 'Clear payoff'], weights: {} as never, version: 'v1' },
      start: 10,
      end: 40,
    });
    expect(reason).toContain('87');
    expect(reason).toContain('strong hook');
    expect(reason).toContain('30s');
  });

  it('handles a clip with no highlights', () => {
    const reason = generateReason({
      score: { total: 50, factors: {} as never, highlights: [], weights: {} as never, version: 'v1' },
      start: 0,
      end: 20,
    });
    expect(reason).toContain('20s');
  });
});

describe('generateMetadata', () => {
  it('produces every field', () => {
    const meta = generateMetadata(TRANSCRIPT, 'podcast');
    expect(meta.title).toBeTruthy();
    expect(meta.hook).toBeTruthy();
    expect(meta.description).toBeTruthy();
    expect(meta.hashtags.length).toBeGreaterThan(0);
    expect(meta.keywords.length).toBeGreaterThan(0);
  });

  it('is deterministic', () => {
    expect(generateMetadata(TRANSCRIPT, 'podcast')).toEqual(generateMetadata(TRANSCRIPT, 'podcast'));
  });
});

describe('textSimilarity', () => {
  it('is 1 for identical text and low for unrelated text', () => {
    expect(textSimilarity(TRANSCRIPT, TRANSCRIPT)).toBeCloseTo(1, 5);
    expect(textSimilarity('pricing experiments churn revenue', 'sailing rigging keelboat tacking')).toBe(0);
  });

  it('is symmetric', () => {
    const a = 'hiring interviews retention';
    const b = 'interviews and hiring decisions';
    expect(textSimilarity(a, b)).toBeCloseTo(textSimilarity(b, a), 6);
  });

  it('handles empty input', () => {
    expect(textSimilarity('', 'anything')).toBe(0);
  });
});
