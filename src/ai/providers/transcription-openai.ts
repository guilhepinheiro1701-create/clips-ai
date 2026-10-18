/**
 * OpenAI Whisper transcription.
 *
 * The API caps uploads at 25 MB, so long audio is split into overlapping
 * chunks by the caller-provided splitter and stitched back together with the
 * chunk offsets applied to every timestamp.
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { env } from '@/lib/env';
import { splitAudio } from '@/video/ffmpeg';
import type { SpeakerData, TranscriptResult, TranscriptSegmentData, TranscriptWord } from '@/types';
import { round } from '@/lib/utils';
import { ProviderError, type TranscribeRequest, type TranscriptionProvider } from './types';

const MAX_CHUNK_BYTES = 24 * 1024 * 1024;
const CHUNK_SECONDS = 900; // 15 minutes of 16 kHz mono wav sits comfortably under the cap.

interface WhisperVerboseResponse {
  language?: string;
  duration?: number;
  text?: string;
  segments?: Array<{ id: number; start: number; end: number; text: string; avg_logprob?: number; no_speech_prob?: number }>;
  words?: Array<{ word: string; start: number; end: number }>;
}

export class OpenAITranscriptionProvider implements TranscriptionProvider {
  readonly id = 'openai';
  readonly label = 'OpenAI Whisper';

  isConfigured(): boolean {
    return Boolean(env.OPENAI_API_KEY);
  }

  private async transcribeChunk(
    filePath: string,
    language: string,
    signal?: AbortSignal,
    prompt?: string,
  ): Promise<WhisperVerboseResponse> {
    const buf = await readFile(filePath);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buf)], { type: 'audio/wav' }), path.basename(filePath));
    form.append('model', env.OPENAI_TRANSCRIBE_MODEL);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');
    form.append('timestamp_granularities[]', 'word');
    if (language && language !== 'auto') form.append('language', language);
    if (prompt) form.append('prompt', prompt);

    const res = await fetch(`${env.OPENAI_BASE_URL.replace(/\/$/, '')}/audio/transcriptions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` },
      body: form,
      signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new ProviderError(
        `OpenAI transcription returned ${res.status}: ${text.slice(0, 300)}`,
        this.id,
        `http_${res.status}`,
        [408, 429, 500, 502, 503, 504].includes(res.status),
      );
    }
    return (await res.json()) as WhisperVerboseResponse;
  }

  async transcribe(req: TranscribeRequest): Promise<TranscriptResult> {
    if (!this.isConfigured()) {
      throw new ProviderError('OPENAI_API_KEY is not set', this.id, 'not_configured', false);
    }

    const size = (await stat(req.audioPath)).size;
    const chunks =
      size <= MAX_CHUNK_BYTES
        ? [{ path: req.audioPath, offset: 0 }]
        : await splitAudio(req.audioPath, CHUNK_SECONDS);

    const segments: TranscriptSegmentData[] = [];
    let language = req.language === 'auto' ? 'en' : req.language;
    let confidenceSum = 0;
    let confidenceCount = 0;

    for (let i = 0; i < chunks.length; i++) {
      if (req.signal?.aborted) throw new ProviderError('Cancelled', this.id, 'cancelled', false);
      const chunk = chunks[i];
      const result = await this.transcribeChunk(chunk.path, req.language, req.signal, req.prompt);
      if (result.language) language = result.language;

      const wordPool: TranscriptWord[] = (result.words ?? []).map((w) => ({
        w: w.word.trim(),
        s: round(w.start + chunk.offset, 3),
        e: round(w.end + chunk.offset, 3),
      }));

      for (const seg of result.segments ?? []) {
        const start = round(seg.start + chunk.offset, 3);
        const end = round(seg.end + chunk.offset, 3);
        // avg_logprob is roughly [-1, 0]; map it to a 0-1 confidence.
        const confidence =
          typeof seg.avg_logprob === 'number' ? Math.max(0, Math.min(1, 1 + seg.avg_logprob)) : 0.85;
        confidenceSum += confidence;
        confidenceCount++;

        segments.push({
          index: segments.length,
          start,
          end,
          text: seg.text.trim(),
          speaker: null, // Whisper does not diarise; see the speaker step.
          confidence: round(confidence, 3),
          words: wordPool.filter((w) => w.s >= start - 0.05 && w.e <= end + 0.05),
        });
      }

      req.onProgress?.((i + 1) / chunks.length);
    }

    if (!segments.length) {
      throw new ProviderError('Transcription returned no speech segments', this.id, 'empty_response', false);
    }

    return {
      language,
      provider: this.id,
      model: env.OPENAI_TRANSCRIBE_MODEL,
      confidence: confidenceCount ? round(confidenceSum / confidenceCount, 3) : 0.85,
      durationSec: req.durationSec,
      fullText: segments.map((s) => s.text).join(' '),
      segments,
      speakers: [] as SpeakerData[],
    };
  }
}
