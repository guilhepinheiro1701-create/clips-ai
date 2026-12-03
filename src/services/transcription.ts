/**
 * TranscriptionService — speech to timed text, plus speaker attribution.
 */
import 'server-only';
import { prisma } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { env } from '@/lib/env';
import { getStorage } from '@/storage';
import { resolveTranscriptionProvider } from '@/ai/registry';
import { ProviderError } from '@/ai/providers/types';
import type { SpeakerData, TranscriptResult, TranscriptSegmentData } from '@/types';
import { round } from '@/lib/utils';
import { fromJson, toJsonOrUndefined } from '@/lib/json';
import { runFfmpeg } from '@/video/ffmpeg';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface TranscribeOptions {
  language: string;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Emitted when the primary provider fails and the demo fallback is used. */
  onFallback?: (reason: string) => void;
  /** Names and terms to spell right (whisper's initial prompt). */
  prompt?: string;
  /** Transcribe only this part of the audio; times stay on the source's clock. */
  range?: { start: number; end: number } | null;
}

/** A transcript of a cut-out piece, moved back onto the source's clock. */
export function shiftTranscript(result: TranscriptResult, offset: number): TranscriptResult {
  if (!offset) return result;
  const t = (v: number) => round(v + offset, 3);
  return {
    ...result,
    segments: result.segments.map((seg) => ({
      ...seg,
      start: t(seg.start),
      end: t(seg.end),
      ...(seg.words ? { words: seg.words.map((w) => ({ ...w, s: t(w.s), e: t(w.e) })) } : {}),
    })),
  };
}

export class TranscriptionService {
  /**
   * Transcribe a video's audio.
   *
   * If the configured provider fails, we fall back to the demo provider rather
   * than failing the whole pipeline — but the caller is told, and the UI shows
   * which provider actually produced the transcript. TRANSCRIPTION_FALLBACK=false
   * turns that off, and the failure is reported instead.
   */
  async transcribeVideo(videoId: string, options: TranscribeOptions): Promise<TranscriptResult> {
    const video = await prisma.video.findUnique({ where: { id: videoId } });
    if (!video?.audioKey) {
      throw new AppError('analysis_failed', 'Audio has not been extracted yet.');
    }

    const storage = getStorage();
    const { path: audioPath, cleanup } = await storage.toLocalPath(video.audioKey);

    try {
      const range = options.range;
      if (!range) return await this.transcribeFile(audioPath, video.durationSec, options);
      // Only the asked-for part: cut it out (a copy of 16 kHz PCM is quick),
      // transcribe that, and put the times back where they were.
      const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-range-'));
      try {
        const piece = path.join(dir, 'range.wav');
        const duration = range.end - range.start;
        await runFfmpeg(
          ['-ss', String(range.start), '-t', String(duration), '-i', audioPath, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', piece],
          { signal: options.signal },
        );
        const result = await this.transcribeFile(piece, duration, options);
        return shiftTranscript(result, range.start);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    } finally {
      await cleanup();
    }
  }

  /**
   * Transcribe an audio file on disk, with the same fallback as above. Used
   * directly for a piece of a stream fetched after the pipeline ran.
   */
  async transcribeFile(audioPath: string, durationSec: number, options: TranscribeOptions): Promise<TranscriptResult> {
    const { provider, fallback } = resolveTranscriptionProvider();
    const demoChosen = env.FORCE_DEMO_MODE || env.TRANSCRIPTION_PROVIDER === 'demo';
    if (!env.TRANSCRIPTION_FALLBACK && !demoChosen && provider.id === fallback.id) {
      throw new AppError('transcription_failed', 'No transcription provider is set up.', { retryable: false });
    }
    const request = {
      audioPath,
      language: options.language,
      durationSec,
      onProgress: options.onProgress,
      signal: options.signal,
      prompt: options.prompt,
    };

    try {
      return await provider.transcribe(request);
    } catch (err) {
      if (options.signal?.aborted) throw err;
      if (provider.id === fallback.id) throw err;

      const reason =
        err instanceof ProviderError
          ? `${provider.label} failed (${err.code}): ${err.message}`
          : `${provider.label} failed: ${(err as Error).message}`;

      if (!env.TRANSCRIPTION_FALLBACK) {
        // No speech is an answer, not a failure. The pipeline decides what it
        // means: a silent stream still has moments, a video has no clips.
        if (err instanceof ProviderError && err.code === 'empty_response') {
          return {
            language: options.language === 'auto' ? 'en' : options.language,
            provider: provider.id,
            model: null,
            confidence: 0,
            durationSec,
            fullText: '',
            segments: [],
            speakers: [],
          };
        }
        throw new AppError('transcription_failed', reason, { retryable: false, cause: err });
      }
      options.onFallback?.(reason);

      return await fallback.transcribe(request);
    }
  }

  /**
   * Add segments to a video's transcript, after the ones already there —
   * a piece of the stream joined onto the source later. Times are already
   * on the source's clock. Creates the transcript if there is none.
   */
  async appendSegments(
    videoId: string,
    segments: TranscriptSegmentData[],
    meta: Pick<TranscriptResult, 'language' | 'provider' | 'model' | 'confidence'>,
  ): Promise<number> {
    if (!segments.length) return 0;
    return prisma.$transaction(async (tx) => {
      let transcript = await tx.transcript.findUnique({ where: { videoId }, include: { speakers: true } });
      if (!transcript) {
        transcript = await tx.transcript.create({
          data: { videoId, language: meta.language, provider: meta.provider, model: meta.model, confidence: meta.confidence },
          include: { speakers: true },
        });
      }
      const last = await tx.transcriptSegment.findFirst({
        where: { transcriptId: transcript.id },
        orderBy: { index: 'desc' },
        select: { index: true },
      });
      const base = (last?.index ?? -1) + 1;

      const speakerIdByKey = new Map(transcript.speakers.map((s) => [s.key, s.id]));
      for (const key of new Set(segments.map((s) => s.speaker).filter((k): k is string => Boolean(k)))) {
        if (speakerIdByKey.has(key)) continue;
        const row = await tx.speaker.create({
          data: {
            transcriptId: transcript.id,
            key,
            label: `Speaker ${speakerIdByKey.size + 1}`,
            color: SPEAKER_COLORS[speakerIdByKey.size % SPEAKER_COLORS.length],
          },
        });
        speakerIdByKey.set(key, row.id);
      }

      await tx.transcriptSegment.createMany({
        data: segments.map((seg, i) => ({
          transcriptId: transcript.id,
          speakerId: seg.speaker ? speakerIdByKey.get(seg.speaker) ?? null : null,
          index: base + i,
          start: seg.start,
          end: seg.end,
          text: seg.text,
          confidence: seg.confidence,
          words: toJsonOrUndefined(seg.words),
        })),
      });
      const text = segments.map((s) => s.text).join(' ');
      await tx.transcript.update({
        where: { id: transcript.id },
        data: { fullText: `${transcript.fullText} ${text}`.trim().slice(0, 1_000_000) },
      });
      return segments.length;
    });
  }

  /** Persist a transcript, replacing any previous one for the video. */
  async save(videoId: string, result: TranscriptResult, range: { start: number; end: number } | null = null) {
    const speakers = result.speakers.length ? result.speakers : deriveSpeakers(result.segments);

    return prisma.$transaction(async (tx) => {
      await tx.transcript.deleteMany({ where: { videoId } });

      const transcript = await tx.transcript.create({
        data: {
          videoId,
          language: result.language,
          provider: result.provider,
          model: result.model,
          confidence: result.confidence,
          fullText: result.fullText.slice(0, 1_000_000),
          durationSec: result.durationSec,
          rangeStart: range?.start ?? null,
          rangeEnd: range?.end ?? null,
        },
      });

      const speakerRows = await Promise.all(
        speakers.map((s, i) =>
          tx.speaker.create({
            data: {
              transcriptId: transcript.id,
              key: s.key,
              label: s.label,
              color: SPEAKER_COLORS[i % SPEAKER_COLORS.length],
              totalSpeakingSec: s.totalSpeakingSec,
            },
          }),
        ),
      );
      const speakerIdByKey = new Map(speakerRows.map((s) => [s.key, s.id]));

      // createMany is one round trip regardless of segment count.
      await tx.transcriptSegment.createMany({
        data: result.segments.map((seg) => ({
          transcriptId: transcript.id,
          speakerId: seg.speaker ? speakerIdByKey.get(seg.speaker) ?? null : null,
          index: seg.index,
          start: seg.start,
          end: seg.end,
          text: seg.text,
          confidence: seg.confidence,
          words: toJsonOrUndefined(seg.words),
        })),
      });

      return transcript;
    });
  }

  async load(videoId: string): Promise<TranscriptSegmentData[]> {
    const transcript = await prisma.transcript.findUnique({
      where: { videoId },
      include: {
        segments: { orderBy: { index: 'asc' }, include: { speaker: true } },
      },
    });
    if (!transcript) return [];

    return transcript.segments.map((s) => ({
      index: s.index,
      start: s.start,
      end: s.end,
      text: s.text,
      speaker: s.speaker?.key ?? null,
      confidence: s.confidence,
      words: fromJson<TranscriptSegmentData['words']>(s.words),
    }));
  }
}

const SPEAKER_COLORS = ['#7c5cff', '#22d3ee', '#f472b6', '#facc15', '#4ade80', '#fb923c'];

/**
 * Speaker attribution when the provider does not diarise.
 *
 * We cannot do real voice-print clustering without an embedding model, so we
 * use the signal we *do* have: a long pause is where the speaker changes in
 * conversational video. Every segment keeps its label, and the UI presents
 * these as inferred turns rather than claiming identified voices.
 */
export function inferSpeakerTurns(
  segments: TranscriptSegmentData[],
  options: { pauseThresholdSec?: number; maxSpeakers?: number } = {},
): TranscriptSegmentData[] {
  const { pauseThresholdSec = 1.1, maxSpeakers = 2 } = options;
  if (!segments.length) return segments;
  if (segments.every((s) => s.speaker)) return segments;

  let current = 1;
  return segments.map((seg, i) => {
    if (i > 0) {
      const gap = seg.start - segments[i - 1].end;
      if (gap >= pauseThresholdSec) {
        current = (current % maxSpeakers) + 1;
      }
    }
    return { ...seg, speaker: seg.speaker ?? `speaker_${current}` };
  });
}

export function deriveSpeakers(segments: TranscriptSegmentData[]): SpeakerData[] {
  const totals = new Map<string, number>();
  for (const seg of segments) {
    if (!seg.speaker) continue;
    totals.set(seg.speaker, (totals.get(seg.speaker) ?? 0) + (seg.end - seg.start));
  }
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, total], i) => ({ key, label: `Speaker ${i + 1}`, totalSpeakingSec: round(total, 2) }));
}

export const transcriptionService = new TranscriptionService();
