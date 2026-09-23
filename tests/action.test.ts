/**
 * Action detection.
 *
 * The cases that matter are the ones that used to be wrong by construction: a
 * video with no speech produced no clips at all, and a video that is loud from
 * end to end must not read as one continuous "moment".
 */
import { describe, expect, it } from 'vitest';
import {
  buildActionCandidates,
  findActionPeaks,
  mergeCandidates,
  windowActionStrength,
} from '@/ai/action';
import type { EnergyEnvelope } from '@/video/audio-energy';
import type { CandidateWindow } from '@/ai/segmentation';
import type { TranscriptSegmentData } from '@/types';
import { DEFAULT_SCORE_WEIGHTS } from '@/types';
import { buildCandidates } from '@/ai/segmentation';
import { scoreCandidate } from '@/ai/scoring';
import { biasWeights, resolveActionBalance } from '@/ai/niche';

const HZ = 20;

/** Build an envelope from a function of time, for readable fixtures. */
function envelope(durationSec: number, at: (t: number) => number): EnergyEnvelope {
  const slots = Math.floor(durationSec * HZ);
  const values = new Float32Array(slots);
  for (let i = 0; i < slots; i++) values[i] = Math.max(0, Math.min(1, at(i / HZ)));
  return { values, hz: HZ, startSec: 0, durationSec: slots / HZ };
}

/** A burst centred on `centre`, half a second wide. */
function burst(t: number, centre: number, height: number, widthSec = 0.5): number {
  const d = Math.abs(t - centre);
  return d < widthSec ? height * (1 - d / widthSec) : 0;
}

function segment(index: number, start: number, end: number, text: string): TranscriptSegmentData {
  return { index, start, end, text, speaker: 'A', confidence: 0.9 } as TranscriptSegmentData;
}

function speechWindow(start: number, end: number): CandidateWindow {
  return {
    start, end, segmentIndices: [], text: 'some words here',
    sceneAlignmentSec: Infinity, speakerCount: 1, source: 'speech',
  };
}

describe('findActionPeaks', () => {
  it('finds bursts that rise out of a quiet background', () => {
    const env = envelope(60, (t) => 0.1 + burst(t, 12, 0.8) + burst(t, 41, 0.7));
    const peaks = findActionPeaks(env);

    expect(peaks.length).toBeGreaterThanOrEqual(2);
    expect(peaks.some((p) => Math.abs(p.time - 12) < 0.5)).toBe(true);
    expect(peaks.some((p) => Math.abs(p.time - 41) < 0.5)).toBe(true);
  });

  it('does not treat constant loudness as action', () => {
    // A gameplay recording with a music bed: loud everywhere, eventful nowhere.
    // Absolute level would call every slot a peak; prominence must not.
    const env = envelope(60, () => 0.92);
    expect(findActionPeaks(env)).toHaveLength(0);
  });

  it('finds a burst that sits on top of an already-loud mix', () => {
    // The same music bed, with one real hit. Normalising against the clip peak
    // means the hit is at 1.0 and the bed at 0.8 — only 0.2 apart.
    const env = envelope(60, (t) => 0.8 + burst(t, 30, 0.2));
    const peaks = findActionPeaks(env, { minProminence: 0.1 });

    expect(peaks).toHaveLength(1);
    expect(peaks[0].time).toBeCloseTo(30, 0);
  });

  it('collapses one long burst into a single peak', () => {
    // Four seconds of sustained noise is one moment, not eighty.
    const env = envelope(60, (t) => 0.1 + (t > 20 && t < 24 ? 0.8 : 0));
    const peaks = findActionPeaks(env);
    expect(peaks.length).toBeLessThanOrEqual(2);
  });

  it('ranks a sharper rise above a gradual swell of the same height', () => {
    const sharp = findActionPeaks(envelope(60, (t) => 0.1 + burst(t, 30, 0.7, 0.4)))[0];
    const gradual = findActionPeaks(envelope(60, (t) => 0.1 + burst(t, 30, 0.7, 4)))[0];

    expect(sharp.rise).toBeGreaterThan(gradual.rise);
    expect(sharp.strength).toBeGreaterThan(gradual.strength);
  });

  it('returns nothing for an empty envelope', () => {
    expect(findActionPeaks({ values: new Float32Array(0), hz: HZ, startSec: 0, durationSec: 0 })).toEqual([]);
  });
});

describe('buildActionCandidates', () => {
  const opts = { minDurationSec: 15, maxDurationSec: 35, videoDurationSec: 300 };

  it('puts the peak past the middle, leaving room to react', () => {
    const [w] = buildActionCandidates([{ time: 100, prominence: 0.5, rise: 0.8, strength: 0.6 }], [], opts);

    const position = (100 - w.start) / (w.end - w.start);
    expect(position).toBeGreaterThan(0.5);
    expect(position).toBeLessThan(0.8);
  });

  it('respects the duration bounds', () => {
    const windows = buildActionCandidates(
      [10, 100, 250].map((time) => ({ time, prominence: 0.5, rise: 0.5, strength: 0.5 })),
      [],
      opts,
    );
    for (const w of windows) {
      expect(w.end - w.start).toBeGreaterThanOrEqual(opts.minDurationSec);
      expect(w.end - w.start).toBeLessThanOrEqual(opts.maxDurationSec);
      expect(w.start).toBeGreaterThanOrEqual(0);
      expect(w.end).toBeLessThanOrEqual(opts.videoDurationSec);
    }
  });

  it('slides rather than shrinks at the start of the video', () => {
    // A peak 2s in cannot be centred; the clip must still be full length.
    const [w] = buildActionCandidates([{ time: 2, prominence: 0.5, rise: 0.5, strength: 0.5 }], [], opts);
    expect(w.start).toBe(0);
    expect(w.end - w.start).toBeGreaterThanOrEqual(opts.minDurationSec);
  });

  it('carries over whatever was said inside the window', () => {
    const segments = [segment(0, 95, 100, 'vamos'), segment(1, 100, 105, 'que vamos'), segment(2, 200, 205, 'outra coisa')];
    const [w] = buildActionCandidates([{ time: 100, prominence: 0.5, rise: 0.5, strength: 0.5 }], segments, opts);

    expect(w.text).toContain('vamos');
    expect(w.text).not.toContain('outra coisa');
    expect(w.segmentIndices).toEqual([0, 1]);
  });
});

describe('mergeCandidates', () => {
  const action: CandidateWindow[] = [
    { start: 10, end: 30, segmentIndices: [], text: '', sceneAlignmentSec: Infinity, speakerCount: 1, source: 'action', actionStrength: 0.9 },
    { start: 200, end: 220, segmentIndices: [], text: '', sceneAlignmentSec: Infinity, speakerCount: 1, source: 'action', actionStrength: 0.5 },
  ];

  it('drops an action window that duplicates a speech window', () => {
    // Same moment, and the speech window has text to be scored on.
    const merged = mergeCandidates([speechWindow(11, 29)], action, { balance: 0.5 });
    expect(merged.filter((w) => w.start === 10)).toHaveLength(0);
    expect(merged.some((w) => w.start === 200)).toBe(true);
  });

  it('keeps action windows where the transcript was not looking', () => {
    const merged = mergeCandidates([speechWindow(100, 130)], action, { balance: 0.5 });
    expect(merged.filter((w) => w.source === 'action')).toHaveLength(2);
  });

  it('returns speech only at balance 0', () => {
    const merged = mergeCandidates([speechWindow(100, 130)], action, { balance: 0 });
    expect(merged.every((w) => w.source === 'speech')).toBe(true);
  });

  it('yields clips from a video with no speech at all', () => {
    // The case the transcript-only pipeline could not serve: silent gameplay
    // produced zero candidates, so zero clips, whatever the balance said.
    const merged = mergeCandidates([], action, { balance: 0.05 });
    expect(merged).toHaveLength(2);
  });

  it('keeps the set sorted by time', () => {
    const merged = mergeCandidates([speechWindow(100, 130)], action, { balance: 0.5 });
    const starts = merged.map((w) => w.start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });
});

describe('windowActionStrength', () => {
  it('is higher over a loud stretch than a quiet one', () => {
    const env = envelope(60, (t) => (t > 30 ? 0.9 : 0.1));
    const loud = windowActionStrength(env, 35, 55)!;
    const quiet = windowActionStrength(env, 5, 25)!;

    expect(loud).toBeGreaterThan(0.8);
    expect(quiet).toBeLessThan(0.2);
  });

  it('is undefined with no envelope, so scoring can stay neutral', () => {
    expect(windowActionStrength(undefined, 0, 10)).toBeUndefined();
  });
});

describe('the whole path, for a video nobody narrated', () => {
  it('turns a silent gameplay recording into ranked clips', () => {
    // Two firefights in five minutes of otherwise quiet play, and not one word
    // spoken. The transcript-only pipeline produced zero candidates here, so
    // zero clips: this is the case the module exists for.
    const env = envelope(300, (t) => 0.08 + burst(t, 80, 0.85) + burst(t, 210, 0.6));

    const speech = buildCandidates([], {
      minDurationSec: 15,
      maxDurationSec: 35,
      videoDurationSec: 300,
    });
    expect(speech).toHaveLength(0); // nothing to grow a window from

    const merged = mergeCandidates(
      speech,
      buildActionCandidates(findActionPeaks(env), [], {
        minDurationSec: 15,
        maxDurationSec: 35,
        videoDurationSec: 300,
      }),
      { balance: resolveActionBalance(null, 'gameplay') },
    );

    expect(merged.length).toBeGreaterThanOrEqual(2);
    expect(merged.every((w) => w.source === 'action')).toBe(true);

    // And they must actually score: a window over a firefight has to outrank
    // one over silence, or generating it would have changed nothing.
    const weights = biasWeights(DEFAULT_SCORE_WEIGHTS, 'gameplay');
    const scoreOf = (w: (typeof merged)[number]) =>
      scoreCandidate(
        {
          text: w.text,
          segments: [],
          start: w.start,
          end: w.end,
          videoDurationSec: 300,
          actionStrength: windowActionStrength(env, w.start, w.end),
          peakStrength: w.actionStrength,
        },
        weights,
      ).total;

    const quiet = scoreCandidate(
      {
        text: '', segments: [], start: 150, end: 175, videoDurationSec: 300,
        actionStrength: windowActionStrength(env, 150, 175), peakStrength: undefined,
      },
      weights,
    ).total;

    for (const w of merged) expect(scoreOf(w)).toBeGreaterThan(quiet);
  });

  it('leaves a transcript-only run exactly as it was', () => {
    // No envelope sampled: every candidate gets the same neutral action value,
    // so relative ordering is untouched and nothing silently reshuffles.
    const a = scoreCandidate({ text: 'a clear and surprising point that lands', segments: [], start: 10, end: 40, videoDurationSec: 300 });
    const b = scoreCandidate({ text: 'a clear and surprising point that lands', segments: [], start: 10, end: 40, videoDurationSec: 300, actionStrength: undefined });
    expect(a.total).toBe(b.total);
    expect(a.factors.action).toBe(0.5);
  });
});
