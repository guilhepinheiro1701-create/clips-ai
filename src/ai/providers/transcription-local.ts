/**
 * Local whisper.cpp adapter.
 *
 * Set LOCAL_WHISPER_PATH to a whisper.cpp `main`/`whisper-cli` binary and
 * LOCAL_WHISPER_MODEL to a .bin model to transcribe entirely offline. We ask
 * for JSON output with word timestamps so captions stay karaoke-capable.
 */
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { env } from '@/lib/env';
import { runCommand } from '@/video/process';
import type { TranscriptResult, TranscriptSegmentData, TranscriptWord } from '@/types';
import { round } from '@/lib/utils';
import { ProviderError, type TranscribeRequest, type TranscriptionProvider } from './types';

interface WhisperCppJson {
  result?: { language?: string };
  transcription?: Array<{
    timestamps?: { from: string; to: string };
    offsets?: { from: number; to: number };
    text?: string;
    tokens?: Array<{ text: string; offsets?: { from: number; to: number }; p?: number }>;
  }>;
}

export class LocalWhisperProvider implements TranscriptionProvider {
  readonly id = 'local';
  readonly label = 'Local whisper.cpp';

  isConfigured(): boolean {
    return Boolean(env.LOCAL_WHISPER_PATH && env.LOCAL_WHISPER_MODEL);
  }

  async transcribe(req: TranscribeRequest): Promise<TranscriptResult> {
    if (!this.isConfigured()) {
      throw new ProviderError(
        'LOCAL_WHISPER_PATH and LOCAL_WHISPER_MODEL must both be set',
        this.id,
        'not_configured',
        false,
      );
    }

    const outPrefix = path.join(os.tmpdir(), `clipforge-whisper-${Date.now()}`);
    const args = [
      '-m', env.LOCAL_WHISPER_MODEL,
      '-f', req.audioPath,
      '-oj',
      '-of', outPrefix,
      '-ml', '1',
    ];
    if (req.language && req.language !== 'auto') args.push('-l', req.language);

    try {
      await runCommand(env.LOCAL_WHISPER_PATH, args, { signal: req.signal, timeoutMs: 60 * 60 * 1000 });
      req.onProgress?.(0.9);

      const raw = await readFile(`${outPrefix}.json`, 'utf8');
      const json = JSON.parse(raw) as WhisperCppJson;
      const rows = json.transcription ?? [];
      if (!rows.length) {
        throw new ProviderError('whisper.cpp produced no segments', this.id, 'empty_response', false);
      }

      const segments: TranscriptSegmentData[] = [];
      // `-ml 1` emits one token per row; regroup into sentence-ish segments.
      let current: TranscriptSegmentData | null = null;
      for (const row of rows) {
        const from = (row.offsets?.from ?? 0) / 1000;
        const to = (row.offsets?.to ?? 0) / 1000;
        const text = (row.text ?? '').trim();
        if (!text) continue;

        if (!current || to - current.start > 8 || /[.!?…]$/.test(current.text)) {
          current = {
            index: segments.length,
            start: round(from, 3),
            end: round(to, 3),
            text: '',
            speaker: null,
            confidence: 0.85,
            words: [],
          };
          segments.push(current);
        }
        current.end = round(to, 3);
        current.text = current.text ? `${current.text} ${text}` : text;
        (current.words as TranscriptWord[]).push({ w: text, s: round(from, 3), e: round(to, 3) });
      }

      req.onProgress?.(1);

      return {
        language: json.result?.language ?? (req.language === 'auto' ? 'en' : req.language),
        provider: this.id,
        model: path.basename(env.LOCAL_WHISPER_MODEL),
        confidence: 0.85,
        durationSec: req.durationSec,
        fullText: segments.map((s) => s.text).join(' '),
        segments,
        speakers: [],
      };
    } finally {
      await rm(`${outPrefix}.json`, { force: true }).catch(() => {});
    }
  }
}
