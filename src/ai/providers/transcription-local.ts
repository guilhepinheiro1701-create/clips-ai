/**
 * Local whisper.cpp adapter.
 *
 * Set LOCAL_WHISPER_PATH to a whisper.cpp `main`/`whisper-cli` binary and
 * LOCAL_WHISPER_MODEL to a .bin model to transcribe entirely offline. We ask
 * for JSON output with word timestamps so captions stay karaoke-capable.
 */
import { readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { env } from '@/lib/env';
import { CommandError, runCommand } from '@/video/process';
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

/**
 * What this whisper.cpp build can do, read once per binary from its own help.
 *
 * Flash attention: a large speed-up on a GPU build and a smaller one on a CPU
 * build, with the same output. Builds from 1.8 have it on already (and offer
 * `--no-flash-attn`); 1.7.x builds have it off behind `-fa`; older ones do not
 * know the flag and would refuse to run if given it.
 *
 * VAD (`--vad`, from 1.7.6): a small Silero model finds where someone is
 * speaking, and whisper decodes only that — a stream has long stretches of
 * game audio, music and silence that cost full decoding time and produce
 * nothing (or hallucinated text). Timestamps stay those of the original audio.
 */
export interface WhisperFeatures {
  flashFlag: boolean;
  vad: boolean;
}

const features = new Map<string, Promise<WhisperFeatures>>();

export function readWhisperFeatures(help: string): WhisperFeatures {
  return {
    flashFlag: /--flash-attn\b/.test(help) && !/--no-flash-attn\b/.test(help),
    vad: /--vad\b/.test(help) && /--vad-model\b/.test(help),
  };
}

/** Kept for callers and tests that only ask about flash attention. */
export function wantsFlashFlag(help: string): boolean {
  return readWhisperFeatures(help).flashFlag;
}

function whisperFeatures(binary: string): Promise<WhisperFeatures> {
  let known = features.get(binary);
  if (!known) {
    let help = '';
    const collect = (chunk: string) => {
      help += chunk;
    };
    known = runCommand(binary, ['-h'], { timeoutMs: 15_000, onStdout: collect, onStderr: collect })
      .catch(() => undefined)
      .then(() => readWhisperFeatures(help));
    features.set(binary, known);
  }
  return known;
}

/** whisper.cpp's own words when the graphics card, not the input, made it fail. */
const GPU_FAILURE = /CUDA error|out of memory|cudaMalloc|failed to allocate|ggml_cuda|ggml_backend_cuda|vk::|Vulkan/i;

export function isGpuFailure(err: unknown): boolean {
  // "no GPU found": it ran on the CPU already, so the CPU would fail the same way.
  return err instanceof CommandError && GPU_FAILURE.test(err.stderr) && !/no GPU found/i.test(err.stderr);
}

function gpuFailureLine(err: unknown): string {
  const stderr = err instanceof CommandError ? err.stderr : '';
  const line = stderr.split('\n').find((l) => GPU_FAILURE.test(l));
  return (line ?? 'unknown error').trim().slice(0, 200);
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

    // whisper.cpp defaults to 4 threads regardless of the machine. On an
    // 8- or 16-core CPU that leaves most of the box idle, and transcribing a
    // 20-minute video is exactly where that shows up.
    // All cores but one: the one left keeps the web server answering clicks.
    const threads = env.LOCAL_WHISPER_THREADS || Math.max(1, (os.availableParallelism?.() ?? os.cpus().length) - 1);

    const args = [
      '-m', env.LOCAL_WHISPER_MODEL,
      '-f', req.audioPath,
      '-oj',
      '-of', outPrefix,
      '-ml', '1',
      '-t', String(threads),
      // Without this the run is a black box: no output at all until it
      // finishes, so a slow transcription is indistinguishable from a hung one.
      '-pp',
      // Belt and braces with the re-joining above: ask whisper.cpp to break on
      // word boundaries rather than token boundaries to begin with.
      '-sow',
    ];
    // Beam search is the other half of the cost. Five candidates is whisper's
    // default and the most accurate; on a CPU it roughly doubles the work, so
    // it is left tunable for anyone who would rather have the time back.
    if (env.LOCAL_WHISPER_BEAM_SIZE > 0) {
      args.push('-bs', String(env.LOCAL_WHISPER_BEAM_SIZE), '-bo', String(env.LOCAL_WHISPER_BEAM_SIZE));
    }
    // whisper.cpp's default is English, not detection: without `-l auto` a
    // Portuguese video came out as an English transcript.
    args.push('-l', req.language || 'auto');
    // The user's vocabulary as whisper's initial prompt: the decoder then
    // favours those spellings ("Gaules", "CBLOL", a guest's surname).
    if (req.prompt) args.push('--prompt', req.prompt);
    const can = await whisperFeatures(env.LOCAL_WHISPER_PATH);
    if (can.flashFlag) args.push('-fa');
    // Only the speech is decoded (see WhisperFeatures). Needs the Silero model
    // `npm run setup:ai` downloads; LOCAL_WHISPER_VAD=false turns it off.
    if (can.vad && env.LOCAL_WHISPER_VAD && env.LOCAL_WHISPER_VAD_MODEL && existsSync(env.LOCAL_WHISPER_VAD_MODEL)) {
      args.push('--vad', '--vad-model', env.LOCAL_WHISPER_VAD_MODEL);
    }

    // A wall-clock limit either kills a healthy run on a slow machine or lets
    // a wedged one sit for an hour. Now that progress is reported, stall is
    // the thing worth measuring: no progress line for this long means stuck,
    // however long the file is.
    const stallMs = env.LOCAL_WHISPER_STALL_MS;
    const killer = new AbortController();
    let stalled = false;
    let stallTimer: NodeJS.Timeout | null = null;
    const resetStall = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        stalled = true;
        killer.abort();
      }, stallMs);
    };
    const onOuterAbort = () => killer.abort();
    req.signal?.addEventListener('abort', onOuterAbort, { once: true });
    resetStall();

    // Progress covers the decode only; the JSON is read afterwards, so this
    // stops just short of 1 and the caller finishes it off.
    const reportProgress = (fraction: number) => req.onProgress?.(Math.min(0.95, Math.max(0, fraction)));
    let lastPercent = -1;

    const run = (runArgs: string[], extraEnv?: Record<string, string>) =>
      runCommand(env.LOCAL_WHISPER_PATH, runArgs, {
        env: extraEnv,
        signal: killer.signal,
        // Backstop only. The stall detector is what actually catches a wedge.
        timeoutMs: env.LOCAL_WHISPER_TIMEOUT_MS,
        onStderr: (chunk) => {
          // `%s: progress = %3d%%`, straight from whisper.cpp.
          for (const match of chunk.matchAll(/progress\s*=\s*(\d+)\s*%/g)) {
            const percent = Number(match[1]);
            if (!Number.isFinite(percent) || percent === lastPercent) continue;
            lastPercent = percent;
            resetStall();
            reportProgress(percent / 100);
          }
        },
      });

    try {
      try {
        await run(args);
      } catch (err) {
        // A GPU build on a card that is busy (another app holding its memory)
        // or broken (CUDA after a suspend) fails outright. The CPU is slower
        // but always there, so a long video still gets transcribed.
        if (stalled || killer.signal.aborted || !isGpuFailure(err)) throw err;
        console.warn(`[whisper] the GPU failed (${gpuFailureLine(err)}); transcribing on the CPU instead`);
        lastPercent = -1;
        resetStall();
        // `-ng` alone is not enough: whisper.cpp still registers the card and
        // puts its cache there, and runs out of memory the same way. With the
        // card hidden from CUDA it has only the CPU.
        await run([...args, '-ng'], { CUDA_VISIBLE_DEVICES: '' });
      }
      req.onProgress?.(0.95);

      const raw = await readFile(`${outPrefix}.json`, 'utf8');
      const json = JSON.parse(raw) as WhisperCppJson;
      const rows = json.transcription ?? [];
      if (!rows.length) {
        throw new ProviderError('whisper.cpp produced no segments', this.id, 'empty_response', false);
      }

      const segments: TranscriptSegmentData[] = [];
      let current: TranscriptSegmentData | null = null;

      /**
       * `-ml 1` makes whisper.cpp emit one *token* per row, and its tokens are
       * sub-word pieces: "procurando" arrives as " proc", "ur", "ando".
       * Whisper marks a word start with a leading space, so trimming each row
       * before using it threw away the only thing distinguishing a new word
       * from the middle of one — which is how captions ended up reading
       * "proc ur ando". Punctuation arrives the same way, unspaced, and so
       * attaches to the word it belongs to by exactly the same rule.
       */
      for (const row of rows) {
        const from = (row.offsets?.from ?? 0) / 1000;
        const to = (row.offsets?.to ?? 0) / 1000;
        const raw = row.text ?? '';
        const token = raw.trim();
        if (!token) continue;

        const words = (current?.words ?? []) as TranscriptWord[];
        if (current && words.length && !/^\s/.test(raw)) {
          const last = words[words.length - 1];
          last.w += token;
          last.e = round(to, 3);
          current.end = round(to, 3);
          continue;
        }

        // Break the segment on a completed sentence, or when it has run long.
        const previous = words[words.length - 1];
        const sentenceEnded = previous ? /[.!?…]$/.test(previous.w) : false;
        if (!current || sentenceEnded || to - current.start > 8) {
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
        (current.words as TranscriptWord[]).push({ w: token, s: round(from, 3), e: round(to, 3) });
      }

      // Derive the text from the words rather than accumulating it separately,
      // so the caption line and the karaoke timings can never disagree.
      for (const segment of segments) {
        segment.text = (segment.words as TranscriptWord[]).map((w) => w.w).join(' ');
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
    } catch (err) {
      if (stalled) {
        // Deterministic: the same file on the same machine will stall again,
        // so retrying only burns another stall window. The job system honours
        // `retryable: false` and stops after this attempt instead of spending
        // three times as long reaching the same place.
        throw new ProviderError(
          `whisper.cpp stopped reporting progress for ${Math.round(stallMs / 60000)} minutes and was stopped` +
            (lastPercent >= 0 ? ` at ${lastPercent}%` : ' before it started'),
          this.id,
          'stalled',
          false,
        );
      }
      throw err;
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
      req.signal?.removeEventListener('abort', onOuterAbort);
      await rm(`${outPrefix}.json`, { force: true }).catch(() => {});
    }
  }
}
