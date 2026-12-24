import { describe, expect, it } from 'vitest';
import {
  MIN_CUE_DURATION,
  cueIndexAt,
  deleteCue,
  insertCue,
  mergeCues,
  moveCue,
  nextCueIndex,
  normalizeCues,
  previousCueIndex,
  shiftCues,
  splitCue,
  updateCueText,
} from '@/lib/captions/operations';
import type { CaptionCue } from '@/types';

function cues(): CaptionCue[] {
  return [
    { start: 0, end: 2, text: 'first cue here' },
    { start: 2, end: 4, text: 'second cue here' },
    { start: 5, end: 7, text: 'third cue here' },
  ];
}

const withWords: CaptionCue[] = [
  {
    start: 0,
    end: 4,
    text: 'one two three four',
    words: [
      { w: 'one', s: 0, e: 1 },
      { w: 'two', s: 1, e: 2 },
      { w: 'three', s: 2, e: 3 },
      { w: 'four', s: 3, e: 4 },
    ],
  },
];

describe('splitCue', () => {
  it('splits into two contiguous cues', () => {
    const result = splitCue(cues(), 0, 1);
    expect(result).toHaveLength(4);
    expect(result[0]).toMatchObject({ start: 0, end: 1 });
    expect(result[1]).toMatchObject({ start: 1, end: 2 });
  });

  it('loses no text', () => {
    const result = splitCue(cues(), 0, 1);
    expect(`${result[0].text} ${result[1].text}`).toBe('first cue here');
  });

  it('splits on a word boundary when word timings exist', () => {
    const result = splitCue(withWords, 0, 2);
    expect(result[0].text).toBe('one two');
    expect(result[1].text).toBe('three four');
    expect(result[0].words).toHaveLength(2);
    expect(result[1].words).toHaveLength(2);
  });

  it('keeps a word that has already started with the first half', () => {
    // "three" spans 2–3, so at t=2.1 it is mid-utterance. Pushing it into the
    // second cue would make it appear on screen after it was spoken.
    const result = splitCue(withWords, 0, 2.1);
    expect(result[0].text).toBe('one two three');
    expect(result[1].text).toBe('four');
  });

  it('never produces an empty half when splitting at the very edge', () => {
    const result = splitCue(withWords, 0, 0.01);
    expect(result).toHaveLength(2);
    expect(result[0].text.trim()).not.toBe('');
    expect(result[1].text.trim()).not.toBe('');
  });

  it('leaves the list alone for an out-of-range index', () => {
    const original = cues();
    expect(splitCue(original, 99, 1)).toBe(original);
  });

  it('does not mutate the input', () => {
    const original = cues();
    const snapshot = JSON.stringify(original);
    splitCue(original, 0, 1);
    expect(JSON.stringify(original)).toBe(snapshot);
  });
});

describe('mergeCues', () => {
  it('joins a cue with the next one', () => {
    const result = mergeCues(cues(), 0);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ start: 0, end: 4, text: 'first cue here second cue here' });
  });

  it('spans a gap between cues', () => {
    const result = mergeCues(cues(), 1);
    expect(result[1]).toMatchObject({ start: 2, end: 7 });
  });

  it('is a no-op on the last cue', () => {
    const original = cues();
    expect(mergeCues(original, 2)).toBe(original);
  });

  it('concatenates word timings in order', () => {
    const list: CaptionCue[] = [
      { start: 0, end: 1, text: 'a', words: [{ w: 'a', s: 0, e: 1 }] },
      { start: 1, end: 2, text: 'b', words: [{ w: 'b', s: 1, e: 2 }] },
    ];
    const result = mergeCues(list, 0);
    expect(result[0].words?.map((w) => w.w)).toEqual(['a', 'b']);
  });
});

describe('deleteCue', () => {
  it('removes the cue', () => {
    const result = deleteCue(cues(), 1);
    expect(result).toHaveLength(2);
    expect(result.map((c) => c.text)).toEqual(['first cue here', 'third cue here']);
  });

  it('ignores an out-of-range index', () => {
    expect(deleteCue(cues(), 99)).toHaveLength(3);
    expect(deleteCue(cues(), -1)).toHaveLength(3);
  });
});

describe('updateCueText', () => {
  it('updates the text', () => {
    expect(updateCueText(cues(), 0, 'changed')[0].text).toBe('changed');
  });

  it('re-times the words when the text changes, so karaoke keeps working', () => {
    const result = updateCueText(withWords, 0, 'completely different');
    expect(result[0].words?.map((w) => w.w)).toEqual(['completely', 'different']);
    expect(result[0].words?.[0].s).toBe(withWords[0].words![0].s);
  });

  it('keeps word timings when the text is unchanged', () => {
    const result = updateCueText(withWords, 0, 'one two three four');
    expect(result[0].words).toHaveLength(4);
  });
});

describe('moveCue', () => {
  it('moves a cue and keeps the list sorted', () => {
    const result = moveCue(cues(), 0, 8, 9, 12);
    expect(result[result.length - 1].text).toBe('first cue here');
    for (let i = 1; i < result.length; i++) {
      expect(result[i].start).toBeGreaterThanOrEqual(result[i - 1].start);
    }
  });

  it('clamps to the clip bounds', () => {
    const result = moveCue(cues(), 0, -5, 20, 10);
    const moved = result.find((c) => c.text === 'first cue here')!;
    expect(moved.start).toBeGreaterThanOrEqual(0);
    expect(moved.end).toBeLessThanOrEqual(10);
  });

  it('enforces the minimum duration', () => {
    const result = moveCue(cues(), 0, 1, 1.001, 10);
    const moved = result.find((c) => c.text === 'first cue here')!;
    expect(moved.end - moved.start).toBeGreaterThanOrEqual(MIN_CUE_DURATION - 0.001);
  });

  it('takes the words along when it moves, and leaves them when an edge does', () => {
    expect(moveCue(withWords, 0, 3, 7, 10)[0].words?.[0]).toMatchObject({ s: 3, e: 4 });
    expect(moveCue(withWords, 0, 0, 6, 10)[0].words?.[0]).toMatchObject({ s: 0, e: 1 });
  });

  it('leaves no overlaps behind', () => {
    const result = moveCue(cues(), 2, 1, 3, 10);
    for (let i = 1; i < result.length; i++) {
      expect(result[i].start).toBeGreaterThanOrEqual(result[i - 1].end - 0.002);
    }
  });
});

describe('insertCue', () => {
  it('inserts into a gap', () => {
    const result = insertCue(cues(), 4.2, 10);
    expect(result).toHaveLength(4);
    const inserted = result.find((c) => c.text === 'Nova fala')!;
    expect(inserted.start).toBeGreaterThanOrEqual(4);
    expect(inserted.end).toBeLessThanOrEqual(5.001);
  });

  it('appends when there is no room at the playhead', () => {
    const packed: CaptionCue[] = [{ start: 0, end: 10, text: 'fills everything' }];
    const result = insertCue(packed, 5, 10);
    expect(result.length).toBeGreaterThan(1);
  });

  it('never creates an overlap', () => {
    const result = insertCue(cues(), 2.5, 10);
    for (let i = 1; i < result.length; i++) {
      expect(result[i].start).toBeGreaterThanOrEqual(result[i - 1].end - 0.002);
    }
  });

  it('works on an empty list', () => {
    const result = insertCue([], 3, 10);
    expect(result).toHaveLength(1);
    expect(result[0].start).toBeGreaterThanOrEqual(0);
  });
});

describe('normalizeCues', () => {
  it('sorts out-of-order cues', () => {
    const messy: CaptionCue[] = [
      { start: 5, end: 6, text: 'c' },
      { start: 0, end: 1, text: 'a' },
      { start: 2, end: 3, text: 'b' },
    ];
    expect(normalizeCues(messy, 10).map((c) => c.text)).toEqual(['a', 'b', 'c']);
  });

  it('removes overlaps', () => {
    const overlapping: CaptionCue[] = [
      { start: 0, end: 5, text: 'a' },
      { start: 2, end: 7, text: 'b' },
    ];
    const result = normalizeCues(overlapping, 10);
    expect(result[0].end).toBeLessThanOrEqual(result[1].start + 0.001);
  });

  it('drops zero-length cues', () => {
    expect(normalizeCues([{ start: 3, end: 3, text: 'x' }], 10)).toHaveLength(0);
  });

  it('clamps to the clip duration', () => {
    const result = normalizeCues([{ start: 8, end: 20, text: 'x' }], 10);
    expect(result[0].end).toBeLessThanOrEqual(10);
  });
});

describe('shiftCues', () => {
  it('moves every cue by the delta', () => {
    const result = shiftCues(cues(), 1, 12);
    expect(result[0].start).toBe(1);
    expect(result[0].end).toBe(3);
  });

  it('shifts word timings too', () => {
    const result = shiftCues(withWords, 2, 12);
    expect(result[0].words?.[0].s).toBe(2);
  });

  it('never leaves a word before the clip', () => {
    // A save with a negative time is refused.
    const [first] = shiftCues(withWords, -2, 10);
    expect(first).toMatchObject({ start: 0, end: 2 });
    expect(first.words?.map((w) => w.s)).toEqual([0, 0, 0, 1]);
  });

  it('drops cues shifted outside the clip', () => {
    const result = shiftCues(cues(), -10, 10);
    expect(result.length).toBeLessThan(3);
  });
});

describe('cue navigation', () => {
  it('finds the cue at a time', () => {
    expect(cueIndexAt(cues(), 0.5)).toBe(0);
    expect(cueIndexAt(cues(), 3)).toBe(1);
    expect(cueIndexAt(cues(), 4.5)).toBe(-1);
  });

  it('finds the next cue', () => {
    expect(nextCueIndex(cues(), 0.5)).toBe(1);
    expect(nextCueIndex(cues(), 3)).toBe(2);
  });

  it('finds the previous cue', () => {
    // "Previous" means the last cue that *starts* before the playhead, so
    // pressing ← mid-cue jumps to that cue's own start first — the behaviour
    // every media player has.
    expect(previousCueIndex(cues(), 3)).toBe(1);
    expect(previousCueIndex(cues(), 2)).toBe(0);
    expect(previousCueIndex(cues(), 6)).toBe(2);
    expect(previousCueIndex(cues(), 0)).toBe(0);
  });
});
