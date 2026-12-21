import { describe, expect, it } from 'vitest';
import {
  activeWord,
  applyKeywordEmphasis,
  applyTextCase,
  buildClipCaptions,
  cueAt,
  segmentToCues,
  wrapText,
} from '@/lib/captions/build';
import { buildAssSubtitles, buildSrt, buildVtt, escapeAssText, toAssColor, toAssTime } from '@/lib/captions/ass';
import { getPresetConfig, mergeCaptionStyle, CAPTION_PRESETS } from '@/lib/captions/presets';
import type { CaptionCue, TranscriptSegmentData } from '@/types';

const style = getPresetConfig('viral');

describe('wrapText', () => {
  it('breaks on word boundaries within the budget', () => {
    const lines = wrapText('the quick brown fox jumps over the lazy dog', 16, 0);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(16);
    expect(lines.join(' ')).toBe('the quick brown fox jumps over the lazy dog');
  });

  it('never splits a word', () => {
    const lines = wrapText('extraordinarily complicated terminology', 10, 0);
    expect(lines).toEqual(['extraordinarily', 'complicated', 'terminology']);
  });

  it('rebalances rather than truncating when maxLines is tight', () => {
    const text = 'one two three four five six seven eight nine ten';
    const lines = wrapText(text, 12, 2);
    expect(lines.length).toBeLessThanOrEqual(2);
    // No word may be lost to the line cap.
    expect(lines.join(' ').split(' ').length).toBe(text.split(' ').length);
  });

  it('returns an empty array for empty input', () => {
    expect(wrapText('   ', 20, 2)).toEqual([]);
  });
});

describe('segmentToCues', () => {
  const segment: TranscriptSegmentData = {
    index: 0,
    start: 10,
    end: 16,
    text: 'this is a reasonably long sentence that should split into several cues',
    speaker: 'speaker_1',
    confidence: 0.9,
    words: 'this is a reasonably long sentence that should split into several cues'
      .split(' ')
      .map((w, i, arr) => ({ w, s: 10 + (6 / arr.length) * i, e: 10 + (6 / arr.length) * (i + 1) })),
  };

  it('keeps cue timings inside the segment', () => {
    const cues = segmentToCues(segment, { maxCharsPerLine: 16, maxLines: 2, wordsPerCue: 0 });
    expect(cues.length).toBeGreaterThan(1);
    for (const cue of cues) {
      expect(cue.start).toBeGreaterThanOrEqual(10);
      expect(cue.end).toBeLessThanOrEqual(16.01);
      expect(cue.end).toBeGreaterThan(cue.start);
    }
  });

  it('produces cues in chronological order', () => {
    const cues = segmentToCues(segment, { maxCharsPerLine: 16, maxLines: 2, wordsPerCue: 0 });
    for (let i = 1; i < cues.length; i++) {
      expect(cues[i].start).toBeGreaterThanOrEqual(cues[i - 1].start);
    }
  });

  it('honours wordsPerCue', () => {
    const cues = segmentToCues(segment, { maxCharsPerLine: 100, maxLines: 2, wordsPerCue: 3 });
    for (const cue of cues) {
      expect(cue.text.split(' ').length).toBeLessThanOrEqual(3);
    }
  });

  it('loses no words when splitting', () => {
    const cues = segmentToCues(segment, { maxCharsPerLine: 16, maxLines: 2, wordsPerCue: 0 });
    expect(cues.map((c) => c.text).join(' ')).toBe(segment.text);
  });

  it('works without word timings', () => {
    const cues = segmentToCues(
      { start: 0, end: 4, text: 'no word level timings available here at all' },
      { maxCharsPerLine: 14, maxLines: 1, wordsPerCue: 0 },
    );
    expect(cues.length).toBeGreaterThan(1);
    expect(cues[cues.length - 1].end).toBeCloseTo(4, 3);
  });
});

describe('buildClipCaptions', () => {
  const segments: TranscriptSegmentData[] = [
    { index: 0, start: 0, end: 5, text: 'before the clip starts entirely', speaker: null, confidence: 0.9 },
    { index: 1, start: 8, end: 14, text: 'this one is fully inside the clip window', speaker: null, confidence: 0.9 },
    { index: 2, start: 18, end: 26, text: 'and this one straddles the clip end boundary', speaker: null, confidence: 0.9 },
  ];

  it('rebases timings so the clip starts at zero', () => {
    const cues = buildClipCaptions(segments, 6, 22, style);
    expect(cues.length).toBeGreaterThan(0);
    expect(Math.min(...cues.map((c) => c.start))).toBeGreaterThanOrEqual(0);
    expect(Math.max(...cues.map((c) => c.end))).toBeLessThanOrEqual(16.01);
  });

  it('excludes segments entirely outside the clip', () => {
    const cues = buildClipCaptions(segments, 6, 22, style);
    expect(cues.some((c) => c.text.includes('before the clip'))).toBe(false);
  });

  it('produces non-overlapping cues', () => {
    const cues = buildClipCaptions(segments, 0, 30, style);
    for (let i = 1; i < cues.length; i++) {
      expect(cues[i].start).toBeGreaterThanOrEqual(cues[i - 1].end - 0.001);
    }
  });

  it('returns nothing when the clip contains no speech', () => {
    expect(buildClipCaptions(segments, 100, 130, style)).toEqual([]);
  });
});

describe('applyKeywordEmphasis', () => {
  it('marks the clip keywords', () => {
    const cues: CaptionCue[] = [{ start: 0, end: 2, text: 'pricing changed everything for us' }];
    applyKeywordEmphasis(cues, ['pricing']);
    expect(cues[0].emphasis).toContain(0);
  });

  it('falls back to the longest content word', () => {
    const cues: CaptionCue[] = [{ start: 0, end: 2, text: 'we tried experimentation once' }];
    applyKeywordEmphasis(cues, []);
    expect(cues[0].emphasis?.length).toBe(1);
    expect(cues[0].text.split(' ')[cues[0].emphasis![0]]).toBe('experimentation');
  });

  it('always marks numbers, and every word of a keyword phrase', () => {
    const cues: CaptionCue[] = [{ start: 0, end: 2, text: 'ganhei 300 mil com a Ana Clara' }];
    applyKeywordEmphasis(cues, ['a Ana Clara']);
    expect(cues[0].emphasis).toEqual([1, 5, 6]);
  });
});

describe('cueAt', () => {
  const cues: CaptionCue[] = [
    { start: 0, end: 2, text: 'a' },
    { start: 2, end: 4, text: 'b' },
    { start: 5, end: 7, text: 'c' },
  ];

  it('finds the cue covering a time', () => {
    expect(cueAt(cues, 0)?.text).toBe('a');
    expect(cueAt(cues, 1.99)?.text).toBe('a');
    expect(cueAt(cues, 2)?.text).toBe('b');
    expect(cueAt(cues, 6)?.text).toBe('c');
  });

  it('returns null in a gap or past the end', () => {
    expect(cueAt(cues, 4.5)).toBeNull();
    expect(cueAt(cues, 99)).toBeNull();
  });
});

describe('toAssColor', () => {
  it('reverses RGB into BGR with inverted alpha', () => {
    // ASS is &HAABBGGRR. #ff0000 is pure red, so with opaque alpha (00) it
    // becomes 00 (alpha) 00 (blue) 00 (green) FF (red).
    expect(toAssColor('#ff0000', 1)).toBe('&H000000FF');
    expect(toAssColor('#0000ff', 1)).toBe('&H00FF0000');
    expect(toAssColor('#ffffff', 1)).toBe('&H00FFFFFF');
  });

  it('inverts opacity into ASS alpha', () => {
    expect(toAssColor('#ffffff', 0)).toBe('&HFFFFFFFF');
    expect(toAssColor('#ffffff', 0.5).slice(0, 4)).toBe('&H80');
  });

  it('expands 3-digit hex and falls back on garbage', () => {
    expect(toAssColor('#f00', 1)).toBe('&H000000FF');
    expect(toAssColor('not-a-color', 1)).toBe('&H00FFFFFF');
  });
});

describe('toAssTime', () => {
  it('formats with centisecond precision', () => {
    expect(toAssTime(0)).toBe('0:00:00.00');
    expect(toAssTime(3.5)).toBe('0:00:03.50');
    expect(toAssTime(65.25)).toBe('0:01:05.25');
    expect(toAssTime(3725.1)).toBe('1:02:05.10');
  });

  it('clamps negatives to zero', () => {
    expect(toAssTime(-5)).toBe('0:00:00.00');
  });

  it('carries rounding into the next second', () => {
    expect(toAssTime(1.999)).toBe('0:00:02.00');
  });
});

describe('escapeAssText', () => {
  it('neutralises ASS markup characters', () => {
    const out = escapeAssText('a {\\b1}bold{\\b0} tag');
    expect(out).not.toContain('{\\');
    expect(out).not.toContain('}');
  });

  it('converts newlines to hard breaks', () => {
    expect(escapeAssText('one\ntwo')).toBe('one\\Ntwo');
  });
});

describe('buildAssSubtitles', () => {
  const cues: CaptionCue[] = [
    { start: 0, end: 2, text: 'hello world', emphasis: [1] },
    { start: 2, end: 4, text: 'second cue here' },
  ];

  it('emits a valid ASS document', () => {
    const ass = buildAssSubtitles(cues, style, { aspectRatio: '9:16' });
    expect(ass).toContain('[Script Info]');
    expect(ass).toContain('[V4+ Styles]');
    expect(ass).toContain('[Events]');
    expect(ass).toContain('PlayResX: 1080');
    expect(ass).toContain('PlayResY: 1920');
  });

  it('emits one Dialogue line per cue', () => {
    const ass = buildAssSubtitles(cues, { ...style, animation: 'fade' }, { aspectRatio: '9:16' });
    expect(ass.match(/^Dialogue:/gm)?.length).toBe(2);
  });

  it('emits karaoke tags when word timings exist', () => {
    const karaokeCues: CaptionCue[] = [
      {
        start: 0,
        end: 2,
        text: 'one two',
        words: [
          { w: 'one', s: 0, e: 1 },
          { w: 'two', s: 1, e: 2 },
        ],
      },
    ];
    const ass = buildAssSubtitles(karaokeCues, { ...style, animation: 'karaoke' }, { aspectRatio: '9:16' });
    // \k (an instant switch, as the preview shows it), one syllable per word.
    expect(ass).toMatch(/\{\\k100\}one \{\\k100\}two/i);
  });

  it('emits one Dialogue per word in word-by-word mode', () => {
    const wordCues: CaptionCue[] = [
      {
        start: 0,
        end: 3,
        text: 'a b c',
        words: [
          { w: 'a', s: 0, e: 1 },
          { w: 'b', s: 1, e: 2 },
          { w: 'c', s: 2, e: 3 },
        ],
      },
    ];
    const ass = buildAssSubtitles(wordCues, { ...style, animation: 'word-by-word' }, { aspectRatio: '9:16' });
    expect(ass.match(/^Dialogue:/gm)?.length).toBe(3);
  });

  it('skips zero-length cues', () => {
    const ass = buildAssSubtitles([{ start: 5, end: 5, text: 'nope' }], style, { aspectRatio: '9:16' });
    expect(ass).not.toContain('nope');
  });

  it('uses the box border style when a background is configured', () => {
    const boxed = buildAssSubtitles(cues, { ...style, backgroundOpacity: 0.8 }, { aspectRatio: '1:1' });
    // BorderStyle is field 15 in the V4+ Style format.
    const fields = boxed.split('\n').find((l) => l.startsWith('Style: Default'))!.split(',');
    expect(fields[15]).toBe('3');
  });
});

describe('buildSrt / buildVtt', () => {
  const cues: CaptionCue[] = [
    { start: 0, end: 1.5, text: 'first' },
    { start: 1.5, end: 3, text: 'second' },
  ];

  it('numbers SRT entries from 1 with comma decimals', () => {
    const srt = buildSrt(cues);
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:01,500\nfirst');
    expect(srt).toContain('2\n');
  });

  it('emits a WEBVTT header with dot decimals', () => {
    const vtt = buildVtt(cues);
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toContain('00:00:00.000 --> 00:00:01.500');
  });
});

describe('presets', () => {
  it('exposes every documented preset', () => {
    const keys = CAPTION_PRESETS.map((p) => p.key);
    expect(keys).toEqual(
      expect.arrayContaining(['classic', 'minimal', 'bold', 'viral', 'podcast', 'highlight', 'karaoke']),
    );
  });

  it('falls back to the base style for an unknown key', () => {
    expect(getPresetConfig('does-not-exist').fontFamily).toBeTruthy();
  });

  it('merges only known keys', () => {
    const merged = mergeCaptionStyle(style, { fontSize: 99, bogus: 1 } as never);
    expect(merged.fontSize).toBe(99);
    expect('bogus' in merged).toBe(false);
  });

  it('ignores undefined overrides', () => {
    const merged = mergeCaptionStyle(style, { fontSize: undefined });
    expect(merged.fontSize).toBe(style.fontSize);
  });
});

describe('applyTextCase', () => {
  it('applies the configured casing', () => {
    expect(applyTextCase('Hello', 'upper')).toBe('HELLO');
    expect(applyTextCase('Hello', 'lower')).toBe('hello');
    expect(applyTextCase('Hello', 'none')).toBe('Hello');
  });
});

describe('active-word captions', () => {
  const style = { ...getPresetConfig('viral'), animation: 'active-word' as const };
  const cue = {
    start: 1,
    end: 3,
    text: 'o harry kane',
    words: [
      { w: 'o', s: 1, e: 1.3 },
      { w: 'harry', s: 1.5, e: 2 },
      { w: 'kane', s: 2.2, e: 2.8 },
    ],
  };

  it('keeps the whole line and lights only the word being said', () => {
    const lines = buildAssSubtitles([cue], style, { aspectRatio: '9:16' })
      .split('\n')
      .filter((l) => l.startsWith('Dialogue:'));
    expect(lines).toHaveLength(3);
    // Back to back: each line ends where the next word starts.
    expect(lines[0]).toContain('0:00:01.00,0:00:01.50');
    expect(lines[1]).toContain('0:00:01.50,0:00:02.20');
    expect(lines[2]).toContain('0:00:02.20,0:00:03.00');
    expect(lines[1]).toMatch(/O \{\\c&H[0-9A-F]+\}HARRY\{\\c&H[0-9A-F]+\} KANE/);
    // Only the first line pops in, and nothing fades out between words.
    expect(lines[0]).toContain('\\fad(80,0)');
    expect(lines[1]).not.toContain('\\fad');
  });

  it('lights the last word through the pause after it in the preview', () => {
    expect(activeWord(cue.words, 1.4, 'active-word')).toBe(0);
    expect(activeWord(cue.words, 2.1, 'active-word')).toBe(1);
  });
});
