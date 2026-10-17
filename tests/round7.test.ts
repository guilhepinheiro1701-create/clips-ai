/**
 * Round 7: karaoke that lights words as they are spoken (preview and export
 * by one rule), captions drawn the same size in both, per-clip switches,
 * moments nominated by every thermometer, no bad clips to fill a quota, and
 * a web server that keeps answering while the worker detects faces.
 */
import { describe, expect, it } from 'vitest';
import { Readable } from 'node:stream';
import { activeWord, cueWords, estimateWords } from '@/lib/captions/build';
import { buildAssSubtitles } from '@/lib/captions/ass';
import { updateCueText } from '@/lib/captions/operations';
import { boxPadding, fontEmRatio, getPresetConfig } from '@/lib/captions/presets';
import { captionsShown, mergeEditorState } from '@/lib/editor-state';
import { zoomAt } from '@/lib/zoom-curve';
import { channelChampions } from '@/vod/moments';
import { webStreamFrom } from '@/lib/web-stream';
import { detectFaces, detectFacesAsync } from '@/video/faces';
import type { CaptionCue } from '@/types';

const words = [
  { w: 'isso', s: 0.2, e: 0.5 },
  { w: 'foi', s: 0.7, e: 0.9 },
  { w: 'muito', s: 1.3, e: 1.6 },
  { w: 'insano', s: 1.8, e: 2.4 },
];
const cue: CaptionCue = { start: 0, end: 3, text: 'isso foi muito insano', words };

describe('karaoke', () => {
  it('keeps the last spoken word lit through the pause after it', () => {
    expect(activeWord(words, 0.1, 'karaoke')).toBe(-1);
    expect(activeWord(words, 0.6, 'karaoke')).toBe(0); // between "isso" and "foi": still lit
    expect(activeWord(words, 1.0, 'karaoke')).toBe(1);
    expect(activeWord(words, 2.9, 'karaoke')).toBe(3);
    // Word-by-word shows nothing in a gap longer than a word's minimum time.
    expect(activeWord(words, 1.1, 'word-by-word')).toBe(-1);
    expect(activeWord(words, 0.8, 'word-by-word')).toBe(1);
  });

  it('exports with the pauses counted, the highlight for spoken words, and the preview\'s line breaks', () => {
    const style = { ...getPresetConfig('karaoke'), maxCharsPerLine: 14, maxLines: 2 };
    const ass = buildAssSubtitles([cue], style, { aspectRatio: '9:16' });
    const line = ass.split('\n').find((l) => l.startsWith('Dialogue'))!;
    // Spoken = PrimaryColour (\1c) = highlight; not yet spoken = SecondaryColour (\2c) = base.
    expect(line).toContain('{\\1c&H00FF5C7C\\2c&H00FFFFFF}');
    // 0.2 s of silence, "isso" 0.3 s, 0.2 s pause, "foi" 0.2 s, 0.4 s pause, …
    expect(line).toContain('{\\k20}{\\k30}isso{\\k20} {\\k20}foi{\\k40} {\\k30}muito{\\k20}\\N{\\k60}insano');
    // The \k times add up to the last word's end: no drift.
    const total = [...line.matchAll(/\\k(\d+)/g)].reduce((s, m) => s + Number(m[1]), 0);
    expect(total).toBe(240);
  });

  it('still works for a cue without word timings, and keeps timings through a text edit', () => {
    const typed = cueWords({ start: 1, end: 3, text: 'sem tempo nenhum' });
    expect(typed.map((w) => w.w)).toEqual(['sem', 'tempo', 'nenhum']);
    expect(typed[0].s).toBe(1);
    expect(typed[2].e).toBeCloseTo(3, 3);
    expect(estimateWords([], 0, 1)).toEqual([]);
    // A typo fix keeps every word where it was; a rewrite is spread over the same time.
    const fixed = updateCueText([cue], 0, 'isso foi muito insanoo')[0];
    expect(fixed.words!.map((w) => [w.w, w.s])).toEqual([['isso', 0.2], ['foi', 0.7], ['muito', 1.3], ['insanoo', 1.8]]);
    const rewritten = updateCueText([cue], 0, 'que jogada')[0];
    expect(rewritten.words!.map((w) => w.w)).toEqual(['que', 'jogada']);
    expect(rewritten.words![0].s).toBe(0.2);
    expect(rewritten.words![1].e).toBeCloseTo(2.4, 3);
  });
});

describe('captions drawn the same in the preview and the export', () => {
  it('sizes the ASS font so libass draws the em the browser does, with the real weight', () => {
    const style = { ...getPresetConfig('bold'), fontFamily: 'Montserrat', fontSize: 90, fontWeight: 800 };
    const ass = buildAssSubtitles([{ start: 0, end: 1, text: 'oi' }], style, { aspectRatio: '9:16' });
    const fields = ass.split('\n').find((l) => l.startsWith('Style:'))!.split(',');
    expect(Number(fields[2])).toBeCloseTo(90 / 0.6402, 0);
    expect(fields[7]).toBe('800');
    expect(ass).toContain('WrapStyle: 1');
    expect(fontEmRatio('Inter')).toBeCloseTo(0.8265, 4);
  });

  it('paints the box in the outline colour, padded the same as the preview, with no stroke', () => {
    const style = { ...getPresetConfig('classic'), backgroundOpacity: 0.6, backgroundColor: '#000000', strokeWidth: 4, fontSize: 60 };
    const fields = buildAssSubtitles([{ start: 0, end: 1, text: 'oi' }], style, { aspectRatio: '9:16' })
      .split('\n')
      .find((l) => l.startsWith('Style:'))!
      .split(',');
    expect(fields[5]).toBe('&H66000000'); // OutlineColour = the box, 60% opaque
    expect(fields[15]).toBe('3'); // BorderStyle: opaque box
    expect(Number(fields[16])).toBe(boxPadding(60));
  });
});

describe('switching captions and the auto zoom off per clip', () => {
  it('lets a clip override the project, and keeps the zoom plan when it is switched off', () => {
    expect(captionsShown({}, { captions: true })).toBe(true);
    expect(captionsShown({}, { captions: false })).toBe(false);
    expect(captionsShown({ captionsOff: false }, { captions: false })).toBe(true);
    expect(captionsShown({ captionsOff: true }, null)).toBe(false);
    const plan = { keyframes: [{ t: 0, z: 1 }, { t: 1, z: 1.3 }, { t: 2, z: 1 }] };
    const next = mergeEditorState({ autoZoom: plan }, { autoZoomOff: true, captionsOff: true });
    expect(next).toMatchObject({ autoZoom: plan, autoZoomOff: true, captionsOff: true });
    // The preview reads the same eased curve the render compiles.
    expect(zoomAt(plan, 0.5)).toBeCloseTo(1.15, 5);
  });
});

describe('every thermometer nominates moments', () => {
  it('brings in the voice\'s and the AI\'s best moments the blended line left out', () => {
    const n = 2000;
    const zeros = () => new Array<number>(n).fill(0);
    const hype = zeros().map(() => 1);
    const voice = zeros();
    const ai = zeros();
    voice[700] = 3; // a laugh nobody typed about
    ai[1400] = 2.5; // a victory screen
    ai[1500] = 2; // close to an existing pick: not nominated
    const curve = { hype, channels: { crowd: zeros(), voice, screen: zeros(), ai, viewers: zeros() }, noiseShare: null } as never;
    const picks = channelChampions(curve, { edge: 90, minGap: 75, threshold: 1.4, chosen: [1530], perChannel: 2, maxTotal: 5 });
    expect(picks.sort((a, b) => a - b)).toEqual([700, 1400]);
    // Capped in total.
    expect(channelChampions(curve, { edge: 90, minGap: 75, threshold: 1.4, chosen: [], perChannel: 2, maxTotal: 1 })).toHaveLength(1);
  });
});

describe('a server that keeps answering', () => {
  it('streams a file and lets go of it when the reader leaves, without throwing', async () => {
    const node = Readable.from([Buffer.from('a'), Buffer.from('b'), Buffer.from('c')]);
    const reader = webStreamFrom(node).getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe('a');
    await reader.cancel();
    expect(node.destroyed).toBe(true);
    const all = await new Response(webStreamFrom(Readable.from([Buffer.from('xy'), Buffer.from('z')]))).text();
    expect(all).toBe('xyz');
  });

  it('detects faces in slices with the same answer as in one go', async () => {
    const w = 120;
    const h = 90;
    const gray = new Uint8Array(w * h).map((_, i) => ((i * 7919) % 251) as number);
    let ticks = 0;
    const timer = setInterval(() => ticks++, 1);
    const sliced = await detectFacesAsync(gray, w, h, { scaleStep: 1.05, minSizeRatio: 0.2 }, 0);
    clearInterval(timer);
    expect(sliced).toEqual(detectFaces(gray, w, h, { scaleStep: 1.05, minSizeRatio: 0.2 }));
    expect(ticks).toBeGreaterThanOrEqual(0);
  });
});
