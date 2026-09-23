import { describe, expect, it } from 'vitest';
import { HighlightService } from '@/services/highlight';
import { DEFAULT_SCORE_WEIGHTS, type ProcessingOptions, type TranscriptSegmentData } from '@/types';

function segments(sentences: string[], speaker: string | null): TranscriptSegmentData[] {
  return sentences.map((text, i) => ({
    index: i,
    start: i * 6,
    end: i * 6 + 5.5,
    text,
    speaker,
    confidence: 0.9,
    words: text.split(' ').map((w, j, arr) => ({
      w,
      s: i * 6 + (j / arr.length) * 5.5,
      e: i * 6 + ((j + 1) / arr.length) * 5.5,
    })),
  }));
}

const options: ProcessingOptions = {
  language: 'pt', clipCount: 'auto', durationPreset: '15-30',
  minDurationSec: 15, maxDurationSec: 90, aspectRatio: '9:16',
  captionPreset: 'bold', intensity: 'balanced', focus: 'auto',
  weights: DEFAULT_SCORE_WEIGHTS, applyBrandKit: false, speechActionBalance: null,
};

const PODCAST_LINES = Array.from({ length: 30 }, (_, i) =>
  i % 3 === 0
    ? 'Bem-vindos a mais um episódio, o nosso convidado hoje veio falar sobre isso.'
    : i % 3 === 1
      ? 'Pois é, exatamente, e o nosso patrocinador ajudou muito nesse bate-papo.'
      : 'Cara, me conta, como foi aquele momento da sua trajetória inteira?');

const GAMEPLAY_LINES = Array.from({ length: 30 }, (_, i) =>
  i % 3 === 0
    ? 'Olha o boss aí, cuidado com o spawn dele agora nessa fase.'
    : i % 3 === 1
      ? 'Peguei um loot muito bom, esse patch nerfou a build e o cooldown.'
      : 'Headshot, foi clutch demais, subi de rank jogando essa partida.');

describe('the niche reaches the clips', () => {
  it('detects a podcast and an gameplay video differently from the same pipeline', async () => {
    const svc = new HighlightService();

    const podcast = await svc.analyze({
      segments: segments(PODCAST_LINES, 'A'),
      scenes: [{ start: 0, end: 180, score: 0.2 }],
      videoDurationSec: 180,
      options,
      transcriptionConfidence: 0.9,
    });

    const gameplay = await svc.analyze({
      segments: segments(GAMEPLAY_LINES, 'A'),
      // Gameplay cuts constantly.
      scenes: Array.from({ length: 40 }, (_, i) => ({ start: i * 4.5, end: i * 4.5 + 4.5, score: 0.8 })),
      videoDurationSec: 180,
      options,
      transcriptionConfidence: 0.9,
    });

    expect(podcast.niche.niche).toBe('podcast');
    expect(gameplay.niche.niche).toBe('gameplay');
    expect(podcast.niche.applied).toBe(true);

    // The whole point: the clips actually differ.
    const avg = (r: typeof podcast) =>
      r.selected.reduce((sum, c) => sum + (c.end - c.start), 0) / Math.max(1, r.selected.length);
    expect(avg(podcast)).toBeGreaterThan(avg(gameplay));
  });

  it('an explicit focus is honoured instead of detected', async () => {
    const svc = new HighlightService();
    const result = await svc.analyze({
      segments: segments(GAMEPLAY_LINES, 'A'),
      scenes: [{ start: 0, end: 180, score: 0.2 }],
      videoDurationSec: 180,
      options: { ...options, focus: 'podcast' },
      transcriptionConfidence: 0.9,
    });

    expect(result.niche.niche).toBe('podcast');
    expect(result.niche.reasons.join(' ')).toContain('you chose');
  });
});
