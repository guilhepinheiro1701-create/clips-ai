/**
 * Deepgram transcription — the one provider here that diarises natively, so it
 * is preferred when a key is present.
 */
import { readFile } from 'node:fs/promises';
import { env } from '@/lib/env';
import type { SpeakerData, TranscriptResult, TranscriptSegmentData, TranscriptWord } from '@/types';
import { round } from '@/lib/utils';
import { ProviderError, type TranscribeRequest, type TranscriptionProvider } from './types';

interface DeepgramWord {
  word: string;
  start: number;
  end: number;
  confidence: number;
  speaker?: number;
  punctuated_word?: string;
}

interface DeepgramResponse {
  metadata?: { duration?: number };
  results?: {
    channels?: Array<{
      detected_language?: string;
      alternatives?: Array<{
        transcript?: string;
        confidence?: number;
        words?: DeepgramWord[];
        paragraphs?: {
          paragraphs?: Array<{
            speaker?: number;
            sentences?: Array<{ text: string; start: number; end: number }>;
          }>;
        };
      }>;
    }>;
  };
}

export class DeepgramTranscriptionProvider implements TranscriptionProvider {
  readonly id = 'deepgram';
  readonly label = 'Deepgram';

  isConfigured(): boolean {
    return Boolean(env.DEEPGRAM_API_KEY);
  }

  async transcribe(req: TranscribeRequest): Promise<TranscriptResult> {
    if (!this.isConfigured()) {
      throw new ProviderError('DEEPGRAM_API_KEY is not set', this.id, 'not_configured', false);
    }

    const params = new URLSearchParams({
      model: env.DEEPGRAM_MODEL,
      punctuate: 'true',
      diarize: 'true',
      paragraphs: 'true',
      smart_format: 'true',
    });
    if (req.language && req.language !== 'auto') params.set('language', req.language);
    else params.set('detect_language', 'true');

    const audio = await readFile(req.audioPath);
    req.onProgress?.(0.1);

    const res = await fetch(`https://api.deepgram.com/v1/listen?${params}`, {
      method: 'POST',
      headers: {
        authorization: `Token ${env.DEEPGRAM_API_KEY}`,
        'content-type': 'audio/wav',
      },
      body: new Uint8Array(audio),
      signal: req.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new ProviderError(
        `Deepgram returned ${res.status}: ${text.slice(0, 300)}`,
        this.id,
        `http_${res.status}`,
        [429, 500, 502, 503, 504].includes(res.status),
      );
    }

    const json = (await res.json()) as DeepgramResponse;
    req.onProgress?.(0.9);

    const channel = json.results?.channels?.[0];
    const alt = channel?.alternatives?.[0];
    const words = alt?.words ?? [];
    if (!words.length) {
      throw new ProviderError('Deepgram returned no words', this.id, 'empty_response', false);
    }

    // Build segments from paragraph sentences when available (better sentence
    // boundaries), otherwise group words by speaker + pause.
    const segments: TranscriptSegmentData[] = [];
    const paragraphs = alt?.paragraphs?.paragraphs ?? [];

    if (paragraphs.length) {
      for (const p of paragraphs) {
        for (const s of p.sentences ?? []) {
          segments.push({
            index: segments.length,
            start: round(s.start, 3),
            end: round(s.end, 3),
            text: s.text.trim(),
            speaker: p.speaker !== undefined ? `speaker_${p.speaker + 1}` : null,
            confidence: alt?.confidence ?? 0.9,
            words: words
              .filter((w) => w.start >= s.start - 0.02 && w.end <= s.end + 0.02)
              .map<TranscriptWord>((w) => ({
                w: (w.punctuated_word ?? w.word).trim(),
                s: round(w.start, 3),
                e: round(w.end, 3),
                c: round(w.confidence, 3),
              })),
          });
        }
      }
    } else {
      let current: TranscriptSegmentData | null = null;
      for (const w of words) {
        const speaker = w.speaker !== undefined ? `speaker_${w.speaker + 1}` : null;
        const gap = current ? w.start - current.end : 0;
        if (!current || speaker !== current.speaker || gap > 0.8 || current.end - current.start > 12) {
          current = {
            index: segments.length,
            start: round(w.start, 3),
            end: round(w.end, 3),
            text: '',
            speaker,
            confidence: w.confidence,
            words: [],
          };
          segments.push(current);
        }
        current.end = round(w.end, 3);
        const token = (w.punctuated_word ?? w.word).trim();
        current.text = current.text ? `${current.text} ${token}` : token;
        current.words!.push({ w: token, s: round(w.start, 3), e: round(w.end, 3), c: round(w.confidence, 3) });
      }
    }

    const speakerTotals = new Map<string, number>();
    for (const s of segments) {
      if (!s.speaker) continue;
      speakerTotals.set(s.speaker, (speakerTotals.get(s.speaker) ?? 0) + (s.end - s.start));
    }
    const speakers: SpeakerData[] = [...speakerTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([key, total], i) => ({ key, label: `Speaker ${i + 1}`, totalSpeakingSec: round(total, 2) }));

    req.onProgress?.(1);

    return {
      language: channel?.detected_language ?? (req.language === 'auto' ? 'en' : req.language),
      provider: this.id,
      model: env.DEEPGRAM_MODEL,
      confidence: round(alt?.confidence ?? 0.9, 3),
      durationSec: json.metadata?.duration ?? req.durationSec,
      fullText: alt?.transcript?.trim() ?? segments.map((s) => s.text).join(' '),
      segments,
      speakers,
    };
  }
}
