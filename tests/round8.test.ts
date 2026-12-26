/**
 * Round 8, from the competitor research: a request in the user's words, a
 * vocabulary, a timeframe, speech cleanup, a headline, sorting and filtering
 * the clips, the finals on a stronger model, and taste per channel.
 */
import { describe, expect, it } from 'vitest';
import { findFillers, isHesitation, mergeRanges, clipRemovals, remapCues } from '@/lib/pauses';
import {
  boostForRequest,
  formatClock,
  instructionLines,
  parseClock,
  processingRange,
  rangeCovers,
  requestKeywords,
  requestMatch,
  segmentsInRange,
  vocabularyTerms,
  whisperPrompt,
  windowInRange,
} from '@/ai/instructions';
import { shiftTranscript } from '@/services/transcription';
import { headlineOverlay, overlayFontFile, overlayLines, wrapOverlayText } from '@/lib/overlay-text';
import { clipKinds, orderClips } from '@/lib/clip-order';
import { CHANNEL_MIN_VERDICTS, channelKey, weighForChannel } from '@/ai/taste';
import { onFinalsModel } from '@/ai/registry';
import type { AIProvider } from '@/ai/providers/types';
import type { ClipCandidate, TranscriptResult, TranscriptWord } from '@/types';

const w = (word: string, s: number, e: number): TranscriptWord => ({ w: word, s, e });

describe('speech cleanup', () => {
  const words = [
    w('então', 0.0, 0.4),
    w('éééé', 0.6, 1.2),
    w('eu', 1.3, 1.4),
    w('eu', 1.5, 1.6),
    w('acho', 1.65, 2.0),
    w('hum,', 2.3, 2.6),
    w('que', 2.8, 3.0),
    w('sim', 3.1, 3.4),
  ];

  it('knows a hesitation from a word that means something', () => {
    expect(isHesitation('éééé')).toBe(true);
    expect(isHesitation('Hmmmm...')).toBe(true);
    expect(isHesitation('uh,')).toBe(true);
    // Lead-ins carry meaning too often to be cut by rule.
    expect(isHesitation('tipo')).toBe(false);
    expect(isHesitation('então')).toBe(false);
    expect(isHesitation('like')).toBe(false);
  });

  it('cuts hesitations between the words either side, and stutters only when asked', () => {
    const fillers = findFillers({ words, clipStart: 0, clipEnd: 4, fillers: true, repeats: false });
    expect(fillers).toEqual([
      { start: 0.46, end: 1.24 },
      { start: 2.06, end: 2.74 },
    ]);
    const both = findFillers({ words, clipStart: 0, clipEnd: 4, fillers: true, repeats: true });
    // "éééé eu" (the first take of "eu eu") is one cut, ending before the second "eu".
    expect(both[0]).toEqual({ start: 0.46, end: 1.44 });
    // Never the first or last word: those are the clip's edges.
    expect(findFillers({ words: [w('um', 0, 0.3), w('ok', 0.5, 0.8)], clipStart: 0, clipEnd: 1, fillers: true, repeats: true })).toEqual([]);
  });

  it('merges with the pauses, and the captions lose the cut words', () => {
    const merged = mergeRanges([{ start: 2, end: 2.5 }, { start: 0.46, end: 1.24 }, { start: 2.48, end: 2.74 }]);
    expect(merged).toEqual([{ start: 0.46, end: 1.24 }, { start: 2, end: 2.74 }]);
    const removed = clipRemovals(merged, 0, 4);
    const cues = remapCues([{ start: 0, end: 3.4, text: 'então éééé eu eu acho hum, que sim', words }], removed);
    expect(cues[0].words!.map((x) => x.w)).toEqual(['então', 'eu', 'eu', 'acho', 'que', 'sim']);
  });
});

describe('the request, the vocabulary and the timeframe', () => {
  it('puts the request and the terms in every AI pass', () => {
    const lines = instructionLines({ instructions: '  as partes  sobre o pai dele ', vocabulary: 'Gaules, CBLOL; gaules\nTribo' });
    expect(lines[0]).toContain('THE CREATOR ASKED FOR: "as partes sobre o pai dele"');
    expect(lines[1]).toBe('Names and terms, spelled the way the creator spells them: Gaules, CBLOL, Tribo');
    expect(instructionLines({})).toEqual([]);
    expect(vocabularyTerms('a,,b , ')).toEqual(['a', 'b']);
    expect(whisperPrompt('Gaules, CBLOL')).toBe('Gaules, CBLOL');
    expect(whisperPrompt('')).toBeUndefined();
  });

  it('brings up the windows that use the request\'s words, a lot without a model and a little with one', () => {
    const keywords = requestKeywords('os momentos em que ele fala do pai e da família');
    expect(keywords).toEqual(['fala', 'pai', 'familia']);
    expect(requestMatch('meu pai sempre falava da nossa família', keywords)).toBe(1);
    const cand = (text: string, total: number) => ({ transcript: text, score: { total } }) as unknown as ClipCandidate;
    const out = boostForRequest([cand('o jogo foi bom', 60), cand('meu pai me ensinou', 55)], 'histórias do pai');
    expect(out.map((c) => c.score.total)).toEqual([60, 61]);
    expect(boostForRequest([cand('x', 1)], undefined)[0].score.total).toBe(1);
  });

  it('works on part of the video only when that part is real', () => {
    expect(processingRange({}, 600)).toBeNull();
    expect(processingRange({ rangeStartSec: 60, rangeEndSec: 300 }, 600)).toEqual({ start: 60, end: 300 });
    expect(processingRange({ rangeStartSec: 120 }, 600)).toEqual({ start: 120, end: 600 });
    expect(processingRange({ rangeEndSec: 9000 }, 600)).toBeNull(); // the whole video
    expect(processingRange({ rangeStartSec: 100, rangeEndSec: 102 }, 600)).toBeNull(); // a slip
    // A transcript of the whole file covers any part; one of a part covers only what is inside it.
    expect(rangeCovers(null, { start: 10, end: 20 })).toBe(true);
    expect(rangeCovers({ start: 0, end: 300 }, { start: 60, end: 300 })).toBe(true);
    expect(rangeCovers({ start: 60, end: 300 }, null)).toBe(false);
    expect(rangeCovers({ start: 60, end: 300 }, { start: 30, end: 300 })).toBe(false);
    const seg = (start: number, end: number) => ({ index: 0, start, end, text: '', confidence: 1, speaker: null });
    expect(segmentsInRange([seg(0, 5), seg(59.9, 70), seg(295, 301)], { start: 60, end: 300 })).toHaveLength(1);
    expect(windowInRange({ start: 61, end: 120 }, { start: 60, end: 300 })).toBe(true);
    expect(windowInRange({ start: 290, end: 320 }, { start: 60, end: 300 })).toBe(false);
  });

  it('puts the times of a cut-out piece back on the source clock', () => {
    const piece: TranscriptResult = {
      language: 'pt', provider: 'local', model: null, confidence: 0.9, durationSec: 10, fullText: 'oi',
      segments: [{ index: 0, start: 1, end: 2, text: 'oi', confidence: 1, speaker: null, words: [w('oi', 1.1, 1.5)] }],
      speakers: [],
    };
    const shifted = shiftTranscript(piece, 120);
    expect(shifted.segments[0]).toMatchObject({ start: 121, end: 122 });
    expect(shifted.segments[0].words![0]).toMatchObject({ s: 121.1, e: 121.5 });
  });

  it('reads the times people type', () => {
    expect(parseClock('1:30')).toBe(90);
    expect(parseClock('1:02:03')).toBe(3723);
    expect(parseClock('45')).toBe(45);
    expect(parseClock('')).toBeNull();
    expect(parseClock('1m30')).toBeNull();
    expect(formatClock(3723)).toBe('1:02:03');
    expect(formatClock(90)).toBe('1:30');
  });
});

describe('the headline and overlays drawn alike', () => {
  it('wraps into balanced lines and shows a bold bar over the first 7 seconds', () => {
    const lines = wrapOverlayText('Ele errou o pulo no último segundo e perdeu tudo', 22).split('\n');
    expect(lines.length).toBe(3);
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(22);
    const h = headlineOverlay('Faltou um pixel', '9:16', 40)!;
    expect(h).toMatchObject({ text: 'FALTOU UM PIXEL', start: 0, end: 7, x: 0.5, fontWeight: 900, backgroundColor: '#FFD400' });
    const long = wrapOverlayText('SE EU FOSSE ADOLESCENTE, COLOCARIA 100% EM BITCOIN', 18, 4).split('\n');
    expect(Math.max(...long.map((l) => l.length))).toBeLessThanOrEqual(18);
    expect(headlineOverlay('', '9:16', 40)).toBeNull();
    expect(headlineOverlay('x', '9:16', 2)).toBeNull();
    expect(overlayLines({ text: 'a\n\n b \n' })).toEqual(['a', 'b']);
    expect(overlayFontFile(800)).toBe('Inter-ExtraBold.ttf');
    expect(overlayFontFile(400)).toBe('Inter-Regular.ttf');
  });
});

describe('sorting and filtering the clips', () => {
  const clips = [
    { id: 'a', index: 0, start: 300, momentKind: 'funny', score: { total: 70 } },
    { id: 'b', index: 1, start: 20, momentKind: 'clutch', score: { total: 82 } },
    { id: 'c', index: 2, start: 150, momentKind: 'funny', score: { total: 75 } },
    { id: 'd', index: 3, start: 90, momentKind: null, score: null },
  ];
  it('orders by rank, score or time, and narrows to one kind', () => {
    expect(orderClips(clips, 'rank').map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(orderClips(clips, 'score').map((c) => c.id)).toEqual(['b', 'c', 'a', 'd']);
    expect(orderClips(clips, 'time').map((c) => c.id)).toEqual(['b', 'd', 'c', 'a']);
    expect(orderClips(clips, 'time', 'funny').map((c) => c.id)).toEqual(['c', 'a']);
    expect(orderClips(clips, 'rank', 'other').map((c) => c.id)).toEqual(['d']);
    expect(clipKinds(clips)).toEqual([{ kind: 'funny', count: 2 }, { kind: 'clutch', count: 1 }, { kind: 'other', count: 1 }]);
    // The input is not reordered.
    expect(clips[0].id).toBe('a');
  });
});

describe('taste per channel', () => {
  it('counts a channel twice once it has enough verdicts of its own', () => {
    const row = (kind: string, channel: string | null) => ({ kind, channel });
    const few = [row('kept', 'gaules'), row('rejected', 'gaules'), row('kept', 'other')];
    expect(weighForChannel(few, 'Gaules')).toMatchObject({ applied: false, ownVerdicts: 2 });
    expect(weighForChannel(few, 'Gaules').rows).toHaveLength(3);
    const many = [...Array.from({ length: CHANNEL_MIN_VERDICTS }, () => row('kept', 'gaules')), row('trimmed', 'gaules'), row('kept', 'x')];
    const out = weighForChannel(many, ' GAULES ');
    expect(out.applied).toBe(true);
    expect(out.rows).toHaveLength(many.length + CHANNEL_MIN_VERDICTS + 1);
    expect(weighForChannel(many, null).applied).toBe(false);
    expect(channelKey('  Casimiro  Miguel ')).toBe('casimiro miguel');
  });
});

describe('the finals on a stronger model', () => {
  it('uses the main provider when no second level is configured', async () => {
    const primary = { id: 'anthropic', label: 'Claude' } as AIProvider;
    const seen: string[] = [];
    const out = await onFinalsModel(primary, async (p) => {
      seen.push(p.id);
      return 42;
    });
    expect(out).toBe(42);
    expect(seen).toEqual(['anthropic']);
  });
});

describe('overlay lines placed by the font, in the export and the preview alike', () => {
  it('centres the block on (x, y) with every line the same pitch', async () => {
    const { overlayLineTop, OVERLAY_LINE_PITCH, OVERLAY_FONT_BOX, overlayPadding } = await import('@/lib/overlay-text');
    // One line: its font box is centred on y.
    expect(overlayLineTop(100, 1, 0)).toBeCloseTo(-(100 * OVERLAY_FONT_BOX) / 2, 6);
    // Two lines: one pitch apart, symmetric about y.
    const a = overlayLineTop(100, 2, 0);
    const b = overlayLineTop(100, 2, 1);
    expect(b - a).toBeCloseTo(100 * OVERLAY_LINE_PITCH, 6);
    expect(a + b + 100 * OVERLAY_FONT_BOX).toBeCloseTo(0, 6);
    // Boxes of neighbouring lines do not overlap.
    const pad = overlayPadding(100);
    expect(100 * OVERLAY_FONT_BOX + 2 * pad.v).toBeLessThan(100 * OVERLAY_LINE_PITCH);
  });

  it('shrinks the letters of a line wider than the frame, and only then', async () => {
    const { overlayFontSize, overlayPadding } = await import('@/lib/overlay-text');
    const { measureText } = await import('@/lib/design/text');
    const long = { text: 'Você passa 20 anos\nCaramba, não mudou em nada a minha', fontSize: 64, fontWeight: 700, backgroundColor: '#000000' };
    const size = overlayFontSize(long, 1080);
    expect(size).toBeLessThan(64);
    const width = measureText('Caramba, não mudou em nada a minha', { font: 'Inter', weight: 700, size, letterSpacing: 0 });
    expect(width + 2 * overlayPadding(size).h).toBeLessThanOrEqual(1080 * 0.95);
    expect(width).toBeGreaterThan(1080 * 0.85);
    expect(overlayFontSize({ ...long, text: 'Por quê?' }, 1080)).toBe(64);
    expect(overlayFontSize({ ...long, text: '  ' }, 1080)).toBe(64);
  });

  it('uses y_align only on an ffmpeg that has it', async () => {
    const { readDrawtextFeatures } = await import('@/video/ffmpeg');
    expect(readDrawtextFeatures('   boxborderw        <string>  set box borders width\n   y_align  <int>  set the y alignment').fontAlign).toBe(true);
    expect(readDrawtextFeatures('   boxborderw        <int>  set box border width').fontAlign).toBe(false);
  });
});
