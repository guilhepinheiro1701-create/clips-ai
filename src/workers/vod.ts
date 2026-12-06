/**
 * The steps a live-stream VOD runs before the ordinary pipeline.
 *
 *   vod_chat      read the chat replay (best effort: a VOD without readable
 *                 chat still works, from the audio)
 *   vod_scan      fetch the lowest rendition, measure loudness (and the
 *                 picture, for long mode), build the timeline, find moments
 *   vod_download  fetch only those moments at full quality and join them
 *                 into the project's source video
 *
 * After these, the project has an ordinary source file and the rest of the
 * pipeline runs on it unchanged — except analysis, which for a VOD is the
 * stream algorithm's second half (src/vod/analyze.ts).
 *
 * Each step saves what it found on the Video row, so a retry resumes after
 * the last step that finished instead of reading eight hours of chat again.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { VideoStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { env } from '@/lib/env';
import { hostLimits, NO_LIMIT } from '@/lib/limits';
import { logJob, skipStep } from '@/services/jobs';
import { getStorage, storageKeys } from '@/storage';
import type { ProcessingOptions } from '@/types';
import { fetchVodChat, loadChat, saveChat } from '@/vod/chat';
import { isNoiseMessage, withoutBots } from '@/vod/reactions';
import { fetchViewerClips } from '@/vod/clips';
import { measureAudio, measureCamMotion, measureVisual } from '@/vod/scan';
import { detectFacecam } from '@/video/facecam';
import { probeMedia } from '@/video/ffmpeg';
import { watchSeries, watchStream } from '@/vod/watch';
import { earsFor } from '@/vod/ears';
import { resolveAIProvider, resolveTranscriptionProvider } from '@/ai/registry';
import { unloadOllamaModel } from '@/ai/providers/ollama';
import { whisperPrompt } from '@/ai/instructions';
import { inferSpeakerTurns, transcriptionService } from '@/services/transcription';
import { joinSectionTranscripts, sectionTranscriber } from '@/vod/section-transcripts';
import { downloadVodScan, downloadVodSections, vodFormats } from '@/vod/source';
import { buildTimeline, estimateChatLag, robustZ, smooth } from '@/vod/timeline';
import { autoShortsCount, findShortsMoments, hypeCurve } from '@/vod/moments';
import { autoLongCount, findLongPeriods } from '@/vod/periods';
import { activityAt, describeMap, nameActivities } from '@/vod/activities';
import { chooseQuality, planSections, stitchSections } from '@/vod/sections';
import { readVodState, vodBounds } from '@/vod/state';
import type { ChatMessage, VodChapter, VodChart, VodState, VodTimeline } from '@/vod/types';
import { step, type PipelineContext } from './steps';

export interface VodStepsInput {
  ctx: PipelineContext;
  project: { id: string; userId: string; name: string };
  videoId: string;
  options: ProcessingOptions;
  noteDegraded: (reason: string) => Promise<void>;
}

async function saveState(videoId: string, state: VodState) {
  await prisma.video.update({ where: { id: videoId }, data: { vod: state as unknown as object } });
}

async function loadState(videoId: string): Promise<VodState> {
  const video = await prisma.video.findUniqueOrThrow({ where: { id: videoId }, select: { vod: true } });
  const state = readVodState(video.vod);
  if (!state) throw new AppError('not_found', 'This project has no stream attached.');
  return state;
}

export async function runVodSteps(input: VodStepsInput): Promise<void> {
  const { ctx, videoId } = input;

  // A VOD whose moments are already downloaded is being re-analysed: the
  // stream is not read again. (Deleting the project and importing again is
  // how to start over.)
  const initial = await loadState(videoId);
  const video = await prisma.video.findUniqueOrThrow({ where: { id: videoId }, select: { storageKey: true } });
  if (initial.sections.length && video.storageKey) {
    for (const key of ['vod_chat', 'vod_scan', 'vod_download'] as const) {
      const exists = await prisma.jobStep.findUnique({ where: { jobId_key: { jobId: ctx.jobId, key } } });
      if (exists && exists.status === 'PENDING') {
        await skipStep(ctx.jobId, key, 'The stream was already read and its moments downloaded — re-analysing those.');
      }
    }
    return;
  }

  // The scan copy does not need the chat. It is fetched — and its sound and
  // picture read — while the chat replay downloads, instead of after it:
  // two network-bound jobs and a CPU-bound one overlap rather than queue.
  const scanDone =
    (await prisma.jobStep.findUnique({ where: { jobId_key: { jobId: ctx.jobId, key: 'vod_scan' } }, select: { status: true } }))
      ?.status === 'COMPLETED';
  const prefetch = scanDone ? null : prefetchScan(initial, ctx.signal);
  try {
    await runChatAndScan(input, prefetch);
  } finally {
    if (prefetch) {
      await prefetch.result.catch(() => undefined);
      await rm(prefetch.dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  await runDownload(input);
}

interface ScanRead {
  scan: { path: string; sizeBytes: number; hasVideo: boolean };
  audio: Awaited<ReturnType<typeof measureAudio>>;
  pictures: Awaited<ReturnType<typeof measureVisual>> | null;
  /** The facecam's movement, when the stream has one. */
  cam: { stepSec: number; values: number[] } | null;
  fetchMs: number;
  measureMs: number;
}

interface ScanPrefetch {
  dir: string;
  /** Rejects with what went wrong; the scan step decides what that means. */
  result: Promise<ScanRead>;
  /** Where progress goes: nowhere until the scan step is running. */
  sink: { report: (fraction: number) => void };
}

/** Find the facecam on the scan copy and measure how it moves; null without one. */
async function measureCam(scanPath: string, durationSec: number, signal: AbortSignal) {
  const probe = await probeMedia(scanPath, { signal });
  if (!probe.width || !probe.height) return null;
  const region = await detectFacecam({ filePath: scanPath, durationSec, sourceWidth: probe.width, sourceHeight: probe.height, signal });
  if (!region || region.w < 12 || region.h < 12) return null;
  return measureCamMotion(scanPath, region, { signal });
}

function prefetchScan(state: VodState, signal: AbortSignal): ScanPrefetch {
  const dir = path.join(os.tmpdir(), `clipforge-vodscan-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const sink = { report: (_fraction: number) => {} };
  const result = (async (): Promise<ScanRead> => {
    await mkdir(dir, { recursive: true });
    const fetchedAt = Date.now();
    const scan = await downloadVodScan(state.info, state.mode, dir, { signal, onProgress: (f) => sink.report(f * 0.5) });
    const fetchMs = Date.now() - fetchedAt;
    // Sound and picture are read at the same time: two ffmpeg passes over
    // the same file, each on its own core, instead of one after the other.
    const measuredAt = Date.now();
    const [audio, pictures, cam] = await Promise.all([
      measureAudio(scan.path, { signal, durationSec: state.info.durationSec, onProgress: (f) => sink.report(0.5 + f * 0.15) }),
      // The picture is a supporting signal: a scan without a video track
      // (an audio-only rendition) still works.
      scan.hasVideo ? measureVisual(scan.path, { signal }).catch(() => null) : Promise.resolve(null),
      // The facecam, if there is one: found on the scan copy, then watched.
      scan.hasVideo ? measureCam(scan.path, state.info.durationSec, signal).catch(() => null) : Promise.resolve(null),
    ]);
    return { scan, audio, pictures, cam, fetchMs, measureMs: Date.now() - measuredAt };
  })();
  // Handled by whoever awaits it; this only keeps an early failure from
  // surfacing as an unhandled rejection while the chat is still being read.
  result.catch(() => undefined);
  return { dir, result, sink };
}

async function runChatAndScan(input: VodStepsInput, prefetch: ScanPrefetch | null): Promise<void> {
  const { ctx, project, videoId, options, noteDegraded } = input;

  // --- Chat ------------------------------------------------------------------
  await step(ctx, 'vod_chat', async (report) => {
    const state = await loadState(videoId);
    try {
      const result = await fetchVodChat(state.info, { signal: ctx.signal, onProgress: (f) => void report(f) });
      const messages = withoutBots(result.messages);
      const key = storageKeys.video(project.userId, project.id, 'chat.json.gz');
      await saveChat(key, messages);
      state.chat = { available: messages.length > 0, messages: messages.length, method: result.method, reason: null, key };
      await saveState(videoId, state);
      const hours = state.info.durationSec / 3600;
      await logJob(
        ctx.jobId,
        'info',
        `Read ${messages.length.toLocaleString('en-US')} chat messages (${Math.round(messages.length / Math.max(hours, 0.01)).toLocaleString('en-US')}/hour) via ${result.method}.`,
        'vod_chat',
      );
      if (!result.complete) await noteDegraded('Part of the chat replay could not be read; those stretches are judged by audio alone.');
      if (messages.length < 50) {
        await noteDegraded('This VOD has almost no chat, so moments are found from the streamer’s audio.');
      }
      const noise = messages.filter((m) => isNoiseMessage(m.text)).length;
      if (noise > messages.length * 0.05) {
        await logJob(
          ctx.jobId,
          'info',
          `${Math.round((noise / Math.max(1, messages.length)) * 100)}% of chat was alerts, bits, raids or commands — counted apart, so a donation train is not mistaken for a moment.`,
          'vod_chat',
        );
      }
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      const reason = (err as Error).message.slice(0, 300);
      state.chat = { available: false, messages: 0, method: null, reason, key: null };
      await saveState(videoId, state);
      await noteDegraded(
        `The chat replay could not be read (${reason}). Moments will be found from the streamer’s audio alone, which misses quiet funny moments.`,
      );
    }

    // Clips viewers made: best effort, never fatal.
    try {
      const found = await fetchViewerClips(state.info, { signal: ctx.signal });
      state.viewerClips = found.clips;
      await saveState(videoId, state);
      await logJob(
        ctx.jobId,
        'info',
        found.clips.length
          ? `Found ${found.clips.length} clip${found.clips.length === 1 ? '' : 's'} viewers made of this broadcast (${found.clips.reduce((s, c) => s + c.views, 0).toLocaleString('en-US')} views) via ${found.method}; they count as strong evidence.`
          : `No viewer-made clips of this broadcast were listed (${found.method}).`,
        'vod_chat',
      );
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      state.viewerClips = [];
      await saveState(videoId, state);
      await logJob(ctx.jobId, 'info', `Viewer clips could not be listed (${(err as Error).message.slice(0, 200)}); the stream is read without them.`, 'vod_chat');
    }
  });

  // --- Scan ------------------------------------------------------------------
  await step(ctx, 'vod_scan', async (report) => {
    const state = await loadState(videoId);
    // Started before the chat step (see runVodSteps); usually done by now.
    const pending = prefetch ?? prefetchScan(state, ctx.signal);
    // Long mode keeps the scan copy until the activities of the live are named.
    let keepScan: string | null = null;
    try {
      let loudness: number[] | null = null;
      let voice: { bright: number[]; bursts: number[]; voiced: number[] } | null = null;
      let visual: Awaited<ReturnType<typeof measureVisual>> | null = null;
      let cam: { stepSec: number; values: number[] } | null = null;
      const messages: ChatMessage[] | null = state.chat?.available && state.chat.key ? await loadChat(state.chat.key) : null;
      const timelineOf = (watch: number[] | null) =>
        buildTimeline({
          durationSec: state.info.durationSec,
          messages,
          loudness,
          visual,
          viewerClips: state.viewerClips ?? null,
          audio: voice,
          watch,
          cam,
        });
      try {
        pending.sink.report = (f) => void report(f);
        const { scan, audio, pictures, cam: camRead, fetchMs, measureMs } = await pending.result;
        cam = camRead;
        await logJob(ctx.jobId, 'info', `Fetched the low-quality scan copy (${Math.round(scan.sizeBytes / 1024 / 1024)} MB) in ${Math.max(1, Math.round(fetchMs / 60000))} min, alongside the chat.`, 'vod_scan');
        loudness = audio.loudness;
        voice = { bright: audio.bright, bursts: audio.bursts, voiced: audio.voiced };
        visual = pictures;
        await report(0.65);
        await logJob(
          ctx.jobId,
          'info',
          `Read the voice (loudness, screams, laughter-like bursts, speech)${visual ? ' and the picture' : ''}${cam ? ', and the streamer on their facecam' : ''} of ${Math.round(state.info.durationSec / 60)} min of stream in ${Math.max(1, Math.round(measureMs / 1000))}s.`,
          'vod_scan',
        );

        // The AI watches the stream, like a clipper scrubbing the VOD — with
        // the other thermometers as its ears.
        if (scan.hasVideo && options.aiWatch !== false && !state.watch?.frames.length) {
          const { provider } = resolveAIProvider();
          const sees = provider.id !== 'heuristic' && (await provider.supportsVision().catch(() => false));
          if (!sees) {
            await logJob(
              ctx.jobId,
              'info',
              provider.id === 'heuristic'
                ? 'No AI model configured, so nobody watched the stream; moments come from chat, voice and picture.'
                : `${provider.label} cannot see images, so it did not watch the stream; moments come from chat, voice and picture.`,
              'vod_scan',
            );
          } else {
            const prelim = timelineOf(null);
            const prelimLag = measureLag(prelim).lagSec;
            const ears = earsFor(prelim, prelimLag, state.info.chapters);
            // What chat, voice and picture already call lively is watched first.
            const prelimHype = hypeCurve(prelim, prelimLag, state.info.chapters).hype;
            const priority = (from: number, to: number) => {
              let best = 0;
              for (let i = Math.floor(from / prelim.binSec); i <= Math.min(prelimHype.length - 1, Math.ceil(to / prelim.binSec)); i++) best = Math.max(best, prelimHype[i]);
              return best;
            };
            const watchedAt = Date.now();
            const watched = await watchStream(provider, scan.path, state.info.durationSec, {
              ears,
              priority,
              budgetMs: env.AI_WATCH_BUDGET_MIN * 60_000,
              signal: ctx.signal,
              onProgress: (f) => void report(0.65 + f * 0.3),
            });
            if (watched.frames.length) {
              state.watch = { stepSec: watched.stepSec, frames: watched.frames };
              const flagged = watched.frames.filter((f) => f.interest >= 0.7).length;
              await logJob(
                ctx.jobId,
                'info',
                `${provider.label} watched the stream (${watched.frames.length} frames, one every ${watched.stepSec}s, in ${Math.max(1, Math.round((Date.now() - watchedAt) / 60000))} min) and flagged ${flagged} spot${flagged === 1 ? '' : 's'} worth a look.`,
                'vod_scan',
              );
            }
            if (watched.skippedSheets) {
              await logJob(
                ctx.jobId,
                'info',
                `Watched the liveliest ${watched.sheets - watched.skippedSheets} of ${watched.sheets} stretches within the ${env.AI_WATCH_BUDGET_MIN}-min budget (AI_WATCH_BUDGET_MIN); the rest count as neutral.`,
                'vod_scan',
              );
            }
            if (watched.failedSheets) {
              await noteDegraded(`${provider.label} could not watch ${watched.failedSheets} of ${watched.sheets} parts of the stream (${watched.firstError}).`);
            }
          }
        }
        if (state.mode === 'long' && scan.hasVideo) keepScan = scan.path;
        else await rm(scan.path, { force: true });
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        if (!state.chat?.available) {
          throw new AppError(
            'upload_failed',
            `Neither the chat nor the audio of this VOD could be read: ${(err as Error).message.slice(0, 300)}`,
            { action: 'Check the VOD is public and still available, and that yt-dlp is up to date (pip install -U yt-dlp).' },
          );
        }
        await noteDegraded(`The stream’s audio could not be scanned (${(err as Error).message.slice(0, 200)}); moments come from chat alone.`);
      }

      const timeline = timelineOf(state.watch?.frames.length ? watchSeries(state.watch.frames, state.watch.stepSec, state.info.durationSec) : null);

      const lag = measureLag(timeline);
      state.lagSec = lag.lagSec;
      state.lagMeasured = lag.measured;
      if (timeline.chat) {
        await logJob(
          ctx.jobId,
          'info',
          lag.measured
            ? `Chat trails the stream by about ${lag.lagSec}s on this channel (measured); reactions are lined up with the moments that caused them.`
            : `Could not measure chat's delay on this stream; assuming ${lag.lagSec}s.`,
          'vod_scan',
        );
      }

      const bounds = vodBounds(state.mode, options);
      const found =
        state.mode === 'long'
          ? findLongPeriods(timeline, {
              ...bounds,
              target: bounds.target ?? autoLongCount(state.info.durationSec),
              lagSec: lag.lagSec,
              chapters: state.info.chapters,
              messages,
              rules: options.long,
              tags: state.watch?.frames.map((f) => ({ t: f.t, tag: f.tag })),
            })
          : findShortsMoments(timeline, {
              ...bounds,
              target: bounds.target ?? autoShortsCount(state.info.durationSec),
              lagSec: lag.lagSec,
              chapters: state.info.chapters,
              messages,
              viewerClips: state.viewerClips ?? [],
              watch: state.watch ?? null,
            });
      if ('activities' in found && found.activities.length) {
        let activities = found.activities;
        // Name what the signals could not, with a model that can see.
        if (keepScan && options.aiWatch !== false && activities.some((a) => a.source === 'signals' || a.source === 'watch')) {
          const { provider } = resolveAIProvider();
          const sees = provider.id !== 'heuristic' && (await provider.supportsVision().catch(() => false));
          if (sees) activities = await nameActivities(provider, keepScan, activities, { signal: ctx.signal });
        }
        state.activities = activities;
        // Periods take the name of the activity they belong to.
        for (const m of found.moments) {
          if (m.chapter) continue;
          const a = activityAt(activities, (m.start + m.end) / 2);
          if (a && a.kind !== 'other') m.label = a.name;
        }
        await logJob(ctx.jobId, 'info', `Map of the live: ${describeMap(activities)}.`, 'vod_scan');
      }
      state.moments = found.moments;
      state.chart = chartFrom(timeline, lag.lagSec, state.info.chapters, 600, state.watch ?? null);
      await saveState(videoId, state);

      if (!found.moments.length) {
        throw new AppError(
          'analysis_failed',
          state.mode === 'long'
            ? 'No stretch of this stream stood out enough to make a long video.'
            : 'Nothing in this stream stood out from its usual activity.',
          { action: state.mode === 'long' ? 'Try Shorts mode, which looks for single moments.' : 'Try a longer VOD, or one with an active chat.' },
        );
      }
      await logJob(
        ctx.jobId,
        'info',
        state.mode === 'long'
          ? `Found ${found.moments.length} period${found.moments.length === 1 ? '' : 's'} worth a long video` +
              `${found.moments.length <= 2 ? ' — finding only a few is normal: most of a stream does not stand on its own' : ''}.`
          : `Found ${found.moments.length} candidate moment${found.moments.length === 1 ? '' : 's'} from ${signalList(timeline)}; the transcript and AI pick the final clips.`,
        'vod_scan',
      );
      await report(1);
    } finally {
      if (keepScan) await rm(keepScan, { force: true }).catch(() => {});
      // The prefetch's folder is the caller's to remove; one made here is ours.
      if (!prefetch) {
        await pending.result.catch(() => undefined);
        await rm(pending.dir, { recursive: true, force: true }).catch(() => {});
      }
    }
  });
}

async function runDownload(input: VodStepsInput): Promise<void> {
  const { ctx, project, videoId, noteDegraded } = input;

  // --- Download --------------------------------------------------------------
  await step(ctx, 'vod_download', async (report) => {
    const state = await loadState(videoId);
    const limits = hostLimits();
    // The moments are fetched at the best rendition up to 1080p: the upload
    // cap guards uploads, and a smaller rendition is a worse clip, not a
    // smaller disk.
    const budgetBytes = NO_LIMIT;
    // Room either side of each moment, so the transcript can find a clean
    // start and the editor can stretch a clip without fetching anything.
    // Past this, the editor fetches more of the stream on demand.
    const pad = state.mode === 'long' ? { before: 60, after: 60 } : { before: 90, after: 60 };
    const maxSourceSec = limits.maxVideoDurationSec;

    // Strongest first, until SOURCE_LIMIT_SEC (when set) is used up.
    const byStrength = [...state.moments].sort((a, b) => b.strength - a.strength);
    const kept: typeof state.moments = [];
    let total = 0;
    for (const m of byStrength) {
      let length = m.end - m.start + pad.before + pad.after;
      if (!kept.length && length > maxSourceSec) {
        // A single period longer than the whole allowance: keep its start.
        m.end = m.start + maxSourceSec - pad.before - pad.after;
        length = maxSourceSec;
      }
      if (kept.length && total + length > maxSourceSec) continue;
      kept.push(m);
      total += length;
    }
    if (kept.length < state.moments.length) {
      await noteDegraded(
        `Downloaded ${kept.length} of ${state.moments.length} moments: SOURCE_LIMIT_SEC allows ${Math.round(maxSourceSec / 60)} minutes of source video per project (0 = no limit).`,
      );
    }
    const planned = planSections(kept, state.info.durationSec, pad);
    const plannedSec = planned.reduce((s, p) => s + p.vodEnd - p.vodStart, 0);

    const quality = chooseQuality(await vodFormats(state.info, ctx.signal), plannedSec, budgetBytes);
    await logJob(
      ctx.jobId,
      'info',
      `Downloading ${planned.length} section${planned.length === 1 ? '' : 's'} (${Math.round(plannedSec / 60)} min of the ${Math.round(state.info.durationSec / 60)} min stream) at ${quality.height ? `${quality.height}p` : 'the best available quality'}.`,
      'vod_download',
    );

    // Each section is transcribed as soon as it lands, while the others
    // download (src/vod/section-transcripts.ts) — unless there already is a
    // transcript to reuse.
    const hasTranscript = Boolean(await prisma.transcript.findUnique({ where: { videoId }, select: { id: true } }));
    const transcriber = hasTranscript
      ? null
      : sectionTranscriber({
          signal: ctx.signal,
          before: async () => {
            if (resolveAIProvider().provider.id === 'ollama' && resolveTranscriptionProvider().provider.id === 'local') {
              await unloadOllamaModel();
            }
          },
          transcribe: async (audioPath, i) => {
            let fellBack = false;
            const result = await transcriptionService.transcribeFile(audioPath, planned[i].vodEnd - planned[i].vodStart, {
              language: input.options.language,
              signal: ctx.signal,
              prompt: whisperPrompt(input.options.vocabulary),
              onFallback: () => {
                fellBack = true;
              },
            });
            return { result, fellBack };
          },
          onDone: (_i, done) => void logJob(ctx.jobId, 'info', `Transcribed section ${done} of ${planned.length} while the others download.`, 'vod_download').catch(() => {}),
        });

    const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-vodsections-'));
    try {
      const got = await downloadVodSections(state.info, planned, dir, {
        selector: quality.selector,
        height: quality.height,
        signal: ctx.signal,
        onProgress: (f) => void report(f * 0.85),
        onSection: (i, file) => transcriber?.add(i, file),
      });
      const joined = path.join(dir, 'source.mp4');
      const sections = await stitchSections(got.files, got.planned, joined, { signal: ctx.signal });
      await report(0.92);

      const filename = 'stream-moments.mp4';
      const key = storageKeys.video(project.userId, project.id, filename);
      const stored = await getStorage().putFile(key, joined, 'video/mp4');
      state.sections = sections;
      state.quality = { selector: quality.selector, height: quality.height };
      // Moments that were not downloaded (SOURCE_LIMIT_SEC) are not clips.
      state.moments = state.moments.filter((m) => sections.some((s) => s.momentIds.includes(m.id)));
      await prisma.video.update({
        where: { id: videoId },
        data: {
          storageKey: key,
          originalName: filename,
          mimeType: 'video/mp4',
          sizeBytes: BigInt(stored.sizeBytes),
          status: VideoStatus.UPLOADED,
          vod: state as unknown as object,
        },
      });

      // The sections' transcripts, laid on the joined file's clock.
      const pieces = transcriber ? await transcriber.finish() : null;
      const transcript = pieces && pieces.size === sections.length ? joinSectionTranscripts(pieces, sections.map((s) => s.start)) : null;
      if (transcript?.segments.length) {
        await transcriptionService.save(videoId, { ...transcript, segments: inferSpeakerTurns(transcript.segments) });
        await logJob(
          ctx.jobId,
          'info',
          `Transcribed all ${sections.length} section${sections.length === 1 ? '' : 's'} while they downloaded (${transcript.segments.length} segments, ${transcript.provider}); the transcription step reuses it.`,
          'vod_download',
        );
      } else if (transcriber) {
        await logJob(
          ctx.jobId,
          'info',
          transcript
            ? 'No speech was heard in the sections while downloading; the whole file is transcribed next to be sure.'
            : 'Some sections could not be transcribed while downloading; the whole file is transcribed next instead.',
          'vod_download',
        );
      }
      await report(1);
    } finally {
      transcriber?.cancel();
      await transcriber?.finish().catch(() => null);
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}

/** "chat, its reactions, the streamer's voice and the picture" — what this run read. */
function signalList(timeline: VodTimeline): string {
  const parts: string[] = [];
  if (timeline.chat) parts.push('chat activity', 'what chat typed');
  if (timeline.loudness) parts.push('the streamer’s voice');
  if (timeline.motion?.some((m) => m > 0)) parts.push('the picture');
  if (timeline.viewerClips) parts.push('viewer clips');
  if (!parts.length) return 'nothing';
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function measureLag(timeline: VodTimeline) {
  const radius = Math.round(300 / timeline.binSec);
  const chatZ = timeline.chat ? robustZ(smooth(timeline.chat, 2), radius, 1) : null;
  const audioZ = timeline.loudness ? robustZ(smooth(timeline.loudness, 1), radius, 2.5) : null;
  return estimateChatLag(audioZ, chatZ, timeline.binSec);
}

/** A few hundred points of the timeline, for the chart. */
export function chartFrom(
  timeline: VodTimeline,
  lagSec: number,
  chapters: VodChapter[] = [],
  maxPoints = 600,
  watch: VodState['watch'] = null,
): VodChart {
  const n = Math.ceil(timeline.durationSec / timeline.binSec);
  const per = Math.max(1, Math.ceil(n / maxPoints));
  const binSec = per * timeline.binSec;
  const hype = hypeCurve(timeline, lagSec, chapters).hype;
  const reduce = (series: number[] | null, how: 'mean' | 'max') => {
    if (!series) return null;
    const out: number[] = [];
    for (let i = 0; i < n; i += per) {
      const slice = series.slice(i, i + per);
      const v = how === 'max' ? Math.max(...slice) : slice.reduce((s, x) => s + x, 0) / Math.max(1, slice.length);
      out.push(Math.round(v * 100) / 100);
    }
    return out;
  };
  return {
    binSec,
    chat: reduce(timeline.chat?.map((c) => c / timeline.binSec) ?? null, 'mean'),
    hype: reduce(hype, 'max') ?? [],
    loudness: reduce(timeline.loudness, 'mean'),
    watch: reduce(timeline.watch?.map((v) => v * 10) ?? null, 'max'),
    tags: (watch?.frames ?? [])
      .filter((f) => f.interest >= 0.6 && f.tag)
      .sort((a, b) => b.interest - a.interest)
      .slice(0, 300)
      .map((f) => ({ t: Math.round(f.t), tag: f.tag }))
      .sort((a, b) => a.t - b.t),
  };
}

