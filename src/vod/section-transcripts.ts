/**
 * Transcribing a stream's sections while the rest are still downloading.
 *
 * The pipeline used to download every moment, join them, and only then
 * transcribe the joined file — so the GPU sat idle through the downloads and
 * the network through the transcription. Each section is complete and
 * self-contained the moment it lands, so it is transcribed then, one at a
 * time (whisper wants the whole machine), and the pieces are laid on the
 * joined file's clock once it exists. The transcription step then finds the
 * transcript already written.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { extractAudio } from '@/video/ffmpeg';
import { round } from '@/lib/utils';
import type { TranscriptResult, TranscriptSegmentData } from '@/types';

export interface SectionTranscriber {
  /** Hand over a section the moment its file is complete. */
  add(index: number, file: string): void;
  /** Wait for every section handed over; null when any of them failed. */
  finish(): Promise<Map<number, TranscriptResult> | null>;
  /** Stop: nothing more is started; work under way finishes or aborts with the signal. */
  cancel(): void;
}

export function sectionTranscriber(options: {
  transcribe: (audioPath: string, index: number) => Promise<{ result: TranscriptResult; fellBack: boolean }>;
  /** Called once, before the first section: e.g. free the GPU for whisper. */
  before?: () => Promise<void>;
  signal?: AbortSignal;
  onDone?: (index: number, done: number) => void;
}): SectionTranscriber {
  const results = new Map<number, TranscriptResult>();
  let chain: Promise<void> = Promise.resolve();
  let failed = false;
  let started = false;
  let cancelled = false;
  let done = 0;

  const one = async (index: number, file: string) => {
    if (failed || cancelled || options.signal?.aborted) return;
    if (!started) {
      started = true;
      await options.before?.().catch(() => {});
    }
    const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-secaudio-'));
    try {
      const wav = path.join(dir, 'audio.wav');
      await extractAudio(file, wav, { signal: options.signal });
      const { result, fellBack } = await options.transcribe(wav, index);
      // A section that fell back to the demo transcript is not a transcript;
      // the regular step will do it properly, and say why.
      if (fellBack) failed = true;
      else results.set(index, result);
      options.onDone?.(index, ++done);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  };

  return {
    add(index, file) {
      chain = chain.then(() => one(index, file)).catch(() => {
        failed = true;
      });
    },
    async finish() {
      await chain;
      return failed || cancelled ? null : results;
    },
    cancel() {
      cancelled = true;
    },
  };
}

/**
 * The sections' transcripts as one, on the joined file's clock: section `i`
 * starts at `offsets[i]`. Segments are renumbered in order.
 */
export function joinSectionTranscripts(results: Map<number, TranscriptResult>, offsets: number[]): TranscriptResult | null {
  const order = [...results.keys()].sort((a, b) => a - b);
  if (!order.length) return null;
  const segments: TranscriptSegmentData[] = [];
  let weighted = 0;
  let spoken = 0;
  for (const i of order) {
    const r = results.get(i)!;
    const offset = offsets[i] ?? 0;
    for (const seg of r.segments) {
      segments.push({
        ...seg,
        index: segments.length,
        start: round(seg.start + offset, 3),
        end: round(seg.end + offset, 3),
        // Speaker labels are per run of the recogniser; across sections they do not match.
        speaker: null,
        ...(seg.words ? { words: seg.words.map((w) => ({ ...w, s: round(w.s + offset, 3), e: round(w.e + offset, 3) })) } : {}),
      });
    }
    const length = r.segments.reduce((s, x) => s + Math.max(0, x.end - x.start), 0);
    weighted += r.confidence * length;
    spoken += length;
  }
  const first = results.get(order[0])!;
  return {
    language: first.language,
    provider: first.provider,
    model: first.model,
    confidence: spoken ? round(weighted / spoken, 3) : first.confidence,
    durationSec: round(Math.max(0, ...segments.map((s) => s.end)), 3),
    fullText: segments.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim(),
    segments,
    speakers: [],
  };
}
