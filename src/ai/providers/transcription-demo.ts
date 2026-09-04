/**
 * DEMO MODE transcription.
 *
 * When no transcription credentials exist we still need a transcript with real
 * timings so that captions, scoring and rendering all exercise the same code
 * paths as production. This provider derives one from the audio itself: ffmpeg
 * gives us a silence map, which yields genuine speech-segment boundaries, and
 * a deterministic script is laid over those boundaries with word-level timings.
 *
 * The result is honest — the UI labels it "demo transcript" — but structurally
 * identical to a real one, so nothing downstream has to special-case it.
 */
import { detectSilences } from '@/video/ffmpeg';
import type { SpeakerData, TranscriptResult, TranscriptSegmentData, TranscriptWord } from '@/types';
import { round } from '@/lib/utils';
import { DEMO_SCRIPT_LINES } from '../demo-script';
import type { TranscribeRequest, TranscriptionProvider } from './types';

/** Lay a line's words across [start, end] proportionally to word length. */
function timeWords(text: string, start: number, end: number): TranscriptWord[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const totalChars = tokens.reduce((sum, t) => sum + t.length + 1, 0);
  const span = Math.max(0.2, end - start);
  const words: TranscriptWord[] = [];
  let cursor = start;
  for (const token of tokens) {
    const share = ((token.length + 1) / totalChars) * span;
    const wEnd = Math.min(end, cursor + share);
    words.push({ w: token, s: round(cursor, 3), e: round(wEnd, 3), c: 0.92 });
    cursor = wEnd;
  }
  if (words.length) words[words.length - 1].e = round(end, 3);
  return words;
}

export class DemoTranscriptionProvider implements TranscriptionProvider {
  readonly id = 'demo';
  readonly label = 'Demo transcript (no API key configured)';

  isConfigured(): boolean {
    return true;
  }

  async transcribe(req: TranscribeRequest): Promise<TranscriptResult> {
    const duration = Math.max(1, req.durationSec);

    // Real speech boundaries from the real audio.
    let speechRanges: Array<{ start: number; end: number }> = [];
    try {
      speechRanges = await detectSilences(req.audioPath, duration, { noiseDb: -32, minSilenceSec: 0.45 });
    } catch {
      speechRanges = [];
    }

    // Fall back to an even grid if the audio is silent or ffmpeg is unavailable.
    if (speechRanges.length < 2) {
      const count = Math.max(4, Math.round(duration / 6));
      speechRanges = Array.from({ length: count }, (_, i) => ({
        start: (duration / count) * i,
        end: (duration / count) * (i + 1) - 0.15,
      }));
    }

    // Merge fragments that are too short to hold a sentence.
    const merged: Array<{ start: number; end: number }> = [];
    for (const r of speechRanges) {
      const last = merged[merged.length - 1];
      if (last && r.start - last.end < 0.35) {
        last.end = r.end;
      } else if (r.end - r.start >= 0.4) {
        merged.push({ ...r });
      } else if (last) {
        last.end = r.end;
      }
    }

    const segments: TranscriptSegmentData[] = [];
    const speakerTotals = new Map<string, number>();
    let scriptIndex = 0;

    for (let i = 0; i < merged.length; i++) {
      const range = merged[i];
      const line = DEMO_SCRIPT_LINES[scriptIndex % DEMO_SCRIPT_LINES.length];
      scriptIndex++;

      // Two speakers, switching on longer pauses — enough to exercise diarisation UI.
      const prev = merged[i - 1];
      const gap = prev ? range.start - prev.end : 0;
      const speaker = gap > 1.2 ? `speaker_${(i % 2) + 1}` : segments.length ? segments[segments.length - 1].speaker! : 'speaker_1';

      const start = round(range.start, 3);
      const end = round(Math.min(duration, Math.max(range.end, range.start + 0.6)), 3);

      segments.push({
        index: segments.length,
        start,
        end,
        text: line.text,
        speaker,
        confidence: 0.9,
        words: timeWords(line.text, start, end),
      });
      speakerTotals.set(speaker, (speakerTotals.get(speaker) ?? 0) + (end - start));

      req.onProgress?.(Math.min(0.99, (i + 1) / merged.length));
    }

    const speakers: SpeakerData[] = [...speakerTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([key, total], i) => ({
        key,
        label: `Speaker ${i + 1}`,
        totalSpeakingSec: round(total, 2),
      }));

    req.onProgress?.(1);

    return {
      language: req.language === 'auto' ? 'en' : req.language,
      provider: this.id,
      model: 'demo-script-v1',
      confidence: 0.9,
      durationSec: duration,
      fullText: segments.map((s) => s.text).join(' '),
      segments,
      speakers,
    };
  }
}
