import { describe, expect, it } from 'vitest';
import { autoClipCount, selectClips, SELECTION_PRESETS } from '@/ai/selection';
import { buildCandidates, findSpeechPauses, snapBoundaries } from '@/ai/segmentation';
import type { ClipCandidate, TranscriptSegmentData } from '@/types';

function candidate(
  start: number,
  end: number,
  total: number,
  transcript: string,
): ClipCandidate {
  return {
    start,
    end,
    title: transcript.slice(0, 20),
    description: '',
    hook: '',
    reason: '',
    transcript,
    hashtags: [],
    keywords: [],
    segmentIndices: [],
    thumbnailTime: start,
    score: {
      total,
      factors: {} as never,
      highlights: [],
      weights: {} as never,
      version: 'v1',
    },
  };
}

describe('selectClips', () => {
  it('returns at most `limit` clips', () => {
    // Each candidate needs genuinely distinct vocabulary — the selector
    // deduplicates on content similarity, not just on time.
    const topics = [
      'pricing experiments revenue churn',
      'hiring interviews retention candidates',
      'kubernetes deployment latency infrastructure',
      'photography lenses aperture composition',
      'marathon training nutrition recovery',
      'jazz improvisation harmony saxophone',
      'sourdough fermentation hydration crumb',
      'astronomy telescopes nebula redshift',
      'woodworking joinery chisels hardwood',
      'negotiation leverage anchoring concessions',
      'typography kerning ligatures typefaces',
      'immunology antibodies vaccines pathogens',
      'chess endgames zugzwang tempo',
      'gardening perennials mulching compost',
      'sailing rigging tacking keelboat',
      'archaeology stratigraphy pottery excavation',
      'cryptography lattices signatures entropy',
      'ceramics glazing kiln porcelain',
      'linguistics phonemes morphology syntax',
      'beekeeping hives pollination swarming',
    ];
    const candidates = topics.map((topic, i) =>
      candidate(i * 100, i * 100 + 40, 90 - i, `A detailed discussion covering ${topic} in depth`),
    );
    const { selected } = selectClips(candidates, { limit: 5, ...SELECTION_PRESETS.balanced });
    expect(selected).toHaveLength(5);
  });

  it('never selects two clips that overlap in time', () => {
    const candidates = [
      candidate(0, 60, 95, 'alpha beta gamma delta epsilon zeta'),
      candidate(10, 70, 94, 'totally different words here nothing shared at all'),
      candidate(200, 260, 80, 'third distinct subject entirely unrelated vocabulary'),
    ];
    const { selected } = selectClips(candidates, { limit: 3, ...SELECTION_PRESETS.balanced });

    for (let i = 0; i < selected.length; i++) {
      for (let j = i + 1; j < selected.length; j++) {
        const a = selected[i];
        const b = selected[j];
        const overlap = Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
        expect(overlap / Math.min(a.end - a.start, b.end - b.start)).toBeLessThan(0.5);
      }
    }
  });

  it('rejects near-duplicate content even when the times do not overlap', () => {
    const text = 'the exact same story about pricing experiments and customer churn every time';
    const candidates = [
      candidate(0, 40, 90, text),
      candidate(500, 540, 88, text),
      candidate(1000, 1040, 70, 'a genuinely different discussion about hiring and interviews'),
    ];
    const { selected } = selectClips(candidates, { limit: 3, ...SELECTION_PRESETS.strict });
    expect(selected).toHaveLength(2);
  });

  it('applies the minimum score floor', () => {
    const candidates = [
      candidate(0, 40, 30, 'low scoring content one'),
      candidate(100, 140, 25, 'low scoring content two different words'),
    ];
    const { selected, rejected } = selectClips(candidates, { limit: 5, minScore: 50 });
    expect(selected).toHaveLength(0);
    expect(rejected.every((r) => r.reason.includes('score floor'))).toBe(true);
  });

  it('returns clips ordered by score descending', () => {
    const candidates = [
      candidate(0, 40, 60, 'first unique subject alpha'),
      candidate(200, 240, 95, 'second unique subject bravo'),
      candidate(400, 440, 78, 'third unique subject charlie'),
    ];
    const { selected } = selectClips(candidates, { limit: 3, ...SELECTION_PRESETS.broad });
    const scores = selected.map((c) => c.score.total);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it('gives a reason for every rejected candidate', () => {
    const candidates = [
      candidate(0, 60, 90, 'shared vocabulary about the same exact topic here'),
      candidate(5, 65, 85, 'shared vocabulary about the same exact topic here'),
    ];
    const { rejected } = selectClips(candidates, { limit: 1, ...SELECTION_PRESETS.balanced });
    expect(rejected.length).toBeGreaterThan(0);
    expect(rejected.every((r) => r.reason.length > 0)).toBe(true);
  });

  it('drops zero-length ranges', () => {
    const { selected, rejected } = selectClips([candidate(10, 10, 90, 'x')], { limit: 3 });
    expect(selected).toHaveLength(0);
    expect(rejected[0].reason).toBe('Zero-length range');
  });

  it('handles an empty candidate list', () => {
    const { selected, rejected } = selectClips([], { limit: 5 });
    expect(selected).toEqual([]);
    expect(rejected).toEqual([]);
  });
});

describe('autoClipCount', () => {
  it('scales with source duration', () => {
    expect(autoClipCount(60)).toBe(1);
    expect(autoClipCount(4 * 60)).toBe(3);
    expect(autoClipCount(10 * 60)).toBe(5);
    expect(autoClipCount(20 * 60)).toBe(8);
    expect(autoClipCount(45 * 60)).toBe(12);
  });

  it('caps at 20 for very long sources', () => {
    expect(autoClipCount(10 * 60 * 60)).toBeLessThanOrEqual(20);
  });
});

// ---------------------------------------------------------------------------

function transcript(count: number, segDuration = 5): TranscriptSegmentData[] {
  return Array.from({ length: count }, (_, i) => ({
    index: i,
    start: i * segDuration,
    end: i * segDuration + segDuration - 0.2,
    text: `This is sentence number ${i} in the transcript with enough words to matter.`,
    speaker: 'speaker_1',
    confidence: 0.9,
  }));
}

describe('buildCandidates', () => {
  it('respects the duration bounds', () => {
    const windows = buildCandidates(transcript(40), {
      minDurationSec: 20,
      maxDurationSec: 40,
      videoDurationSec: 200,
    });
    expect(windows.length).toBeGreaterThan(0);
    for (const w of windows) {
      const duration = w.end - w.start;
      expect(duration).toBeGreaterThanOrEqual(20);
      expect(duration).toBeLessThanOrEqual(40.01);
    }
  });

  it('starts every window on a real segment boundary', () => {
    const segments = transcript(30);
    const starts = new Set(segments.map((s) => s.start));
    const windows = buildCandidates(segments, {
      minDurationSec: 15,
      maxDurationSec: 45,
      videoDurationSec: 150,
    });
    for (const w of windows) expect(starts.has(w.start)).toBe(true);
  });

  it('returns nothing for an empty transcript', () => {
    expect(buildCandidates([], { minDurationSec: 15, maxDurationSec: 60, videoDurationSec: 100 })).toEqual([]);
  });

  it('caps the candidate count while still covering the whole timeline', () => {
    const segments = transcript(400, 3);
    const windows = buildCandidates(segments, {
      minDurationSec: 15,
      maxDurationSec: 60,
      videoDurationSec: 1200,
      maxCandidates: 50,
    });
    expect(windows.length).toBeLessThanOrEqual(50);
    // The last window should still be near the end of the source.
    expect(Math.max(...windows.map((w) => w.end))).toBeGreaterThan(600);
  });
});

describe('findSpeechPauses', () => {
  it('finds gaps between segments', () => {
    const segments: TranscriptSegmentData[] = [
      { index: 0, start: 0, end: 5, text: 'a', speaker: null, confidence: 1 },
      { index: 1, start: 6, end: 10, text: 'b', speaker: null, confidence: 1 },
      { index: 2, start: 10.05, end: 14, text: 'c', speaker: null, confidence: 1 },
    ];
    const pauses = findSpeechPauses(segments, 0.3);
    expect(pauses).toHaveLength(1);
    expect(pauses[0]).toBeCloseTo(5.5, 2);
  });
});

describe('snapBoundaries', () => {
  const base = {
    start: 10.4,
    end: 40.6,
    segmentIndices: [],
    text: 'x',
    sceneAlignmentSec: 0,
    speakerCount: 1,
  };

  it('snaps onto a nearby pause', () => {
    const snapped = snapBoundaries(base, [10.0, 41.0], undefined, {
      minDurationSec: 20,
      maxDurationSec: 60,
      videoDurationSec: 100,
    });
    expect(snapped.start).toBe(10);
    expect(snapped.end).toBe(41);
  });

  it('leaves the window alone when snapping would break the duration contract', () => {
    // Both boundaries have an anchor within tolerance, but snapping to them
    // would shrink the window to 28.8s — below the 30s minimum — so the
    // original window must survive intact.
    const snapped = snapBoundaries(base, [11.2, 40.0], undefined, {
      minDurationSec: 30,
      maxDurationSec: 60,
      videoDurationSec: 100,
    });
    expect(snapped.start).toBe(base.start);
    expect(snapped.end).toBe(base.end);
  });

  it('is a no-op when there are no anchors', () => {
    expect(snapBoundaries(base, [], undefined, {
      minDurationSec: 10,
      maxDurationSec: 60,
      videoDurationSec: 100,
    })).toEqual(base);
  });
});

describe('clips with nothing said in them', () => {
  it('does not call separate action moments duplicates because their titles look alike', () => {
    // Wordless windows are named after their timestamp, so the names share
    // most of their words. Names are not content; three different fights are
    // three different clips.
    const wordless = [25, 60, 95, 140].map((t) => ({
      ...candidate(t - 10, t + 8, 70, ''),
      title: `Action moment at ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`,
    }));

    const result = selectClips(wordless, { limit: 4 });
    expect(result.selected).toHaveLength(4);
  });
});
