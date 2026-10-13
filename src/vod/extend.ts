/**
 * Fetching more of a stream after it was processed.
 *
 * The first pass downloads only the stretches around the moments it found.
 * A user who wants a clip to start earlier than that stretch, end later, or
 * who wants a clip of a moment the algorithm passed over, needs the part of
 * the broadcast that was never downloaded. This fetches it.
 *
 * New pieces are **appended** to the end of the project's source, never
 * spliced into the middle: every existing clip, transcript line and reframe
 * keyframe keeps its time. A clip that is extended moves to the new piece
 * (which spans its old stretch and the extension), and only that clip's
 * times shift. The section map keeps track of which part of the joined file
 * is which part of the broadcast.
 *
 * The joined source and its preview are written under new names each time
 * rather than overwritten: a render or the editor may be reading the old
 * ones, and on Windows an open file cannot be replaced.
 */
import 'server-only';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ClipStatus, Prisma, type Clip } from '@prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { planLimits } from '@/lib/auth';
import { fromJsonOr, toJson } from '@/lib/json';
import { mergeEditorState, type EditorState } from '@/lib/editor-state';
import { getStorage, storageKeys } from '@/storage';
import { extractAudio, probeMedia } from '@/video/ffmpeg';
import { fetchRemoteMetadata } from '@/video/ytdlp';
import { getSubjectDetector } from '@/video/subject';
import type { FacecamRegion } from '@/video/facecam';
import { getPresetConfig } from '@/lib/captions/presets';
import { nicheProfile } from '@/ai/niche';
import { videoService } from '@/services/video';
import { inferSpeakerTurns, transcriptionService } from '@/services/transcription';
import { usageService } from '@/services/usage';
import { DEFAULT_PROCESSING_OPTIONS, type ProcessingOptions, type ReframePlan } from '@/types';
import { captionClip, frameClip, thumbnailClip } from '@/workers/clip-finish';
import { chooseQuality, concatFiles, downloadSections } from './sections';
import { fromVodTime, sectionAt, toVodTime } from './clock';
import { readVodState, vodBounds } from './state';
import { analyzeStream, streamNiche } from './analyze';
import { chapterAt } from './probe';
import { loadChat } from './chat';
import { sampleChat } from './moments';
import type { VodMoment, VodSection, VodState } from './types';

export interface EditContext {
  signal: AbortSignal;
  /** 0-1 for the step running. */
  report: (fraction: number) => Promise<void> | void;
  log: (message: string) => Promise<void>;
  noteDegraded: (reason: string) => Promise<void>;
}

/** Seconds of extra room fetched beyond what was asked for, either side. */
const MARGIN_SEC = 30;

async function loadProject(videoId: string) {
  const video = await prisma.video.findUniqueOrThrow({
    where: { id: videoId },
    include: { project: { include: { user: true } } },
  });
  const state = readVodState(video.vod);
  if (!state) throw new AppError('validation_error', 'This project was not made from a stream VOD.');
  if (!video.storageKey || !state.sections.length) {
    throw new AppError('conflict', 'The stream has not finished processing yet.');
  }
  return { video, state };
}

function covering(sections: VodSection[], vodStart: number, vodEnd: number): VodSection | null {
  return sections.find((s) => s.vodStart <= vodStart + 0.5 && s.vodStart + (s.end - s.start) >= vodEnd - 0.5) ?? null;
}

/**
 * Make [vodStart, vodEnd] of the broadcast part of the project's source.
 * Reuses a section that already covers it; otherwise downloads it, appends
 * it, transcribes just that piece, and rebuilds the preview.
 */
export async function appendVodRange(
  videoId: string,
  range: { vodStart: number; vodEnd: number; momentIds?: string[] },
  ctx: EditContext,
): Promise<{ section: VodSection; reused: boolean }> {
  const { video, state } = await loadProject(videoId);
  const vodStart = Math.max(0, Math.floor(range.vodStart));
  const vodEnd = Math.min(state.info.durationSec, Math.ceil(range.vodEnd));
  if (vodEnd - vodStart < 3) throw new AppError('validation_error', 'That part of the stream is too short to fetch.');

  const existing = covering(state.sections, vodStart, vodEnd);
  if (existing) {
    await ctx.log('That part of the stream was already downloaded — no fetch needed.');
    await ctx.report(1);
    return { section: existing, reused: true };
  }

  const limits = planLimits(video.project.user.plan);
  const maxSourceSec = Math.min(limits.maxVideoDurationSec, env.MAX_VIDEO_DURATION_SEC);
  if (video.durationSec + (vodEnd - vodStart) > maxSourceSec) {
    throw new AppError(
      'file_too_large',
      `Fetching ${Math.round((vodEnd - vodStart) / 60)} more minutes would take this project's source past the ${Math.round(maxSourceSec / 60)} minutes your plan allows.`,
      { action: 'Delete clips you no longer need in a new project, or upgrade your plan.', retryable: false },
    );
  }

  let selector = state.quality?.selector ?? null;
  if (!selector) {
    const meta = await fetchRemoteMetadata(state.info.url, { signal: ctx.signal });
    const formats = Array.isArray(meta.formats) ? (meta.formats as Array<Record<string, unknown>>) : [];
    selector = chooseQuality(
      formats.map((f) => ({
        height: typeof f.height === 'number' ? f.height : null,
        tbr: typeof f.tbr === 'number' ? f.tbr : null,
        vcodec: typeof f.vcodec === 'string' ? f.vcodec : null,
      })),
      vodEnd - vodStart,
      Math.min(limits.maxUploadBytes, env.MAX_UPLOAD_BYTES),
    ).selector;
  }

  await ctx.log(`Fetching ${fmt(vodStart)}–${fmt(vodEnd)} of the stream.`);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-vodmore-'));
  const storage = getStorage();
  try {
    const [piece] = await downloadSections(state.info.url, [{ vodStart, vodEnd, momentIds: range.momentIds ?? [] }], dir, {
      selector,
      signal: ctx.signal,
      onProgress: (f) => void ctx.report(f * 0.45),
    });

    // Append to the joined source, under a new name.
    const { path: sourcePath, cleanup } = await storage.toLocalPath(video.storageKey!);
    let before: number;
    const joined = path.join(dir, 'joined.mp4');
    try {
      before = (await probeMedia(sourcePath, { signal: ctx.signal })).durationSec;
      await concatFiles([sourcePath, piece], joined, { signal: ctx.signal });
    } finally {
      await cleanup();
    }
    const after = (await probeMedia(joined, { signal: ctx.signal })).durationSec;
    const version = state.sections.length + 1;
    const key = storageKeys.video(video.project.userId, video.projectId, `stream-moments-v${version}.mp4`);
    const stored = await storage.putFile(key, joined, 'video/mp4');
    await ctx.report(0.55);

    const section: VodSection = { start: round(before), end: round(after), vodStart, momentIds: range.momentIds ?? [] };

    // Transcribe just the new piece, on the joined file's clock.
    const wav = path.join(dir, 'piece.wav');
    const pieceLength = (await probeMedia(piece, { signal: ctx.signal })).durationSec;
    await extractAudio(piece, wav, { durationSec: pieceLength, signal: ctx.signal });
    const options = projectOptions(video.project.options);
    const result = await transcriptionService.transcribeFile(wav, pieceLength, {
      language: options.language,
      signal: ctx.signal,
      onProgress: (f) => void ctx.report(0.55 + f * 0.3),
      onFallback: (reason) => void ctx.noteDegraded(reason),
    });
    const offset = section.start;
    const shifted = inferSpeakerTurns(result.segments).map((s) => ({
      ...s,
      start: round(s.start + offset),
      end: round(s.end + offset),
      words: s.words?.map((w) => ({ ...w, s: round(w.s + offset), e: round(w.e + offset) })),
    }));
    await transcriptionService.appendSegments(video.id, shifted, result);

    const oldKey = video.storageKey!;
    const oldPreview = video.previewKey;
    const oldAudio = video.audioKey;
    state.sections.push(section);
    await prisma.video.update({
      where: { id: video.id },
      data: {
        storageKey: key,
        sizeBytes: BigInt(stored.sizeBytes),
        durationSec: round(after),
        audioKey: null,
        previewKey: null,
        vod: state as unknown as object,
      },
    });

    // The whole-file audio and the browser preview follow the new source.
    await videoService.extractAudio(video.id, { signal: ctx.signal });
    await ctx.report(0.92);
    await videoService.generatePreview(video.id, { signal: ctx.signal, version });
    await ctx.report(1);

    // The old files go; one still open somewhere (Windows) stays until the next cleanup.
    for (const k of [oldKey, oldPreview, oldAudio]) {
      if (k && k !== key) await storage.delete(k).catch(() => {});
    }
    await usageService.refreshStorage(video.project.userId).catch(() => 0);
    await ctx.log(`Added ${Math.round(after - before)}s of the stream (${shifted.length} transcript lines) to the project.`);
    return { section, reused: false };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function projectOptions(json: unknown): ProcessingOptions {
  return { ...DEFAULT_PROCESSING_OPTIONS, ...((json as Partial<ProcessingOptions>) ?? {}) };
}

// ---------------------------------------------------------------------------
// Extending a clip
// ---------------------------------------------------------------------------

/**
 * Let a clip start `before` seconds earlier and end `after` seconds later
 * than it does, fetching that part of the broadcast if it was never
 * downloaded. Either may be negative (a trim), or zero.
 */
export async function extendClip(
  clipId: string,
  amount: { before: number; after: number },
  ctx: EditContext & { finish: EditContext },
): Promise<{ clipId: string; fetched: boolean }> {
  const clip = await prisma.clip.findUniqueOrThrow({ where: { id: clipId }, include: { project: { include: { video: true } } } });
  const video = clip.project.video;
  if (!video) throw new AppError('not_found', 'This clip has no source video.');
  const { state } = await loadProject(video.id);

  const old = sectionAt(state.sections, clip.start);
  if (!old) throw new AppError('conflict', 'This clip is not inside a downloaded part of the stream.');
  const vodClipStart = toVodTime(state.sections, clip.start)!;
  const vodClipEnd = vodClipStart + (clip.end - clip.start);
  const want = {
    start: Math.max(0, vodClipStart - amount.before),
    end: Math.min(state.info.durationSec, vodClipEnd + amount.after),
  };
  if (want.end - want.start < 1) throw new AppError('validation_error', 'That would leave the clip with nothing in it.');

  // The new stretch spans the clip's old one as well as the extension, with
  // a margin, so the user can keep trimming either way without fetching again.
  const oldVodEnd = old.vodStart + (old.end - old.start);
  const range = {
    vodStart: Math.max(0, Math.min(old.vodStart, want.start - MARGIN_SEC)),
    vodEnd: Math.min(state.info.durationSec, Math.max(oldVodEnd, want.end + MARGIN_SEC)),
    momentIds: old.momentIds,
  };
  const { section, reused } = await appendVodRange(video.id, range, ctx);

  const newStart = fromVodTime([section], want.start) ?? section.start;
  const newEnd = fromVodTime([section], want.end) ?? section.end;
  // Where the clip's old start sits in the new section: everything tied to
  // the source clock (reframe keyframes, removed pauses, the thumbnail) moves
  // by this much.
  const delta = (fromVodTime([section], vodClipStart) ?? section.start) - clip.start;
  await moveClip(clip, { delta, start: newStart, end: newEnd });
  await ctx.log(
    `Clip now runs ${fmt(want.start)}–${fmt(want.end)} in the stream (${Math.round(newEnd - newStart)}s).`,
  );

  // Re-plan the framing and rebuild captions over the clip's new extent.
  await finishOne(clip.id, state, ctx.finish, { reframe: true });
  return { clipId: clip.id, fetched: !reused };
}

/**
 * Shift a clip onto new source times: `delta` for everything on the source
 * clock, then the new start and end. Captions are rebuilt by the caller.
 */
async function moveClip(clip: Clip, to: { delta: number; start: number; end: number }) {
  const reframe = fromJsonOr<ReframePlan | null>(clip.reframe, null);
  const editor = fromJsonOr<EditorState>(clip.editorState, {});
  const shifted: EditorState = {
    ...editor,
    ...(editor.pauses?.ranges
      ? { pauses: { ...editor.pauses, ranges: editor.pauses.ranges.map((r) => ({ ...r, start: r.start + to.delta, end: r.end + to.delta })) } }
      : {}),
  };
  // The auto-zoom plan is clip-relative: it only moves if the start moves
  // relative to the clip's old start.
  const nextEditor = mergeEditorState(shifted, undefined, {
    oldStart: clip.start + to.delta,
    newStart: to.start,
    newEnd: to.end,
  });

  await prisma.clip.update({
    where: { id: clip.id },
    data: {
      start: round(to.start),
      end: round(to.end),
      thumbnailTime: round(Math.min(to.end - 0.2, Math.max(to.start, clip.thumbnailTime + to.delta))),
      ...(reframe ? { reframe: toJson({ ...reframe, keyframes: reframe.keyframes.map((k) => ({ ...k, t: round(k.t + to.delta) })) }) } : {}),
      editorState: toJson(nextEditor),
      captions: Prisma.JsonNull,
      untouched: false,
      ...(clip.status === ClipStatus.RENDERED ? { status: ClipStatus.READY } : {}),
      errorMessage: null,
    },
  });
}

// ---------------------------------------------------------------------------
// A clip from any point of the stream
// ---------------------------------------------------------------------------

/**
 * Make a clip at `vodTime` — a moment the algorithm found but did not pick,
 * or any point the user chose on the timeline. The stretch is fetched if
 * needed, and the clip goes through the same fitting, AI judgement and
 * scoring as the ones the analysis made.
 */
export async function clipAtVodTime(
  projectId: string,
  request: { vodTime: number; momentId: string | null },
  ctx: EditContext & { finish: EditContext },
): Promise<{ clipId: string; fetched: boolean }> {
  const video = await prisma.video.findUniqueOrThrow({ where: { projectId } });
  const { state } = await loadProject(video.id);
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  const options = projectOptions(project.options);
  const bounds = vodBounds(state.mode, options);

  const moment =
    (request.momentId && state.moments.find((m) => m.id === request.momentId)) ||
    (await syntheticMoment(state, request.vodTime, bounds));
  // A moment already inside a downloaded part needs nothing fetched; one
  // that is not gets room either side, like the first download gave.
  const pad = state.mode === 'long' ? { before: 60, after: 60 } : { before: 60, after: 45 };
  const inside = covering(state.sections, moment.start, moment.end);
  const range = inside
    ? { vodStart: inside.vodStart, vodEnd: inside.vodStart + (inside.end - inside.start), momentIds: [moment.id] }
    : { vodStart: moment.start - pad.before, vodEnd: moment.end + pad.after, momentIds: [moment.id] };
  const { section, reused } = await appendVodRange(video.id, range, ctx);

  // Record a moment the user added, so it shows on the timeline.
  const fresh = (await loadProject(video.id)).state;
  if (!fresh.moments.some((m) => m.id === moment.id)) fresh.moments.push(moment);
  const at = fresh.sections.findIndex((s) => s.start === section.start && s.vodStart === section.vodStart);
  if (at >= 0 && !fresh.sections[at].momentIds.includes(moment.id)) fresh.sections[at].momentIds.push(moment.id);
  await prisma.video.update({ where: { id: video.id }, data: { vod: fresh as unknown as object } });

  await ctx.finish.log('Fitting the clip to what was said and scoring it.');
  const segments = await transcriptionService.load(video.id);
  const transcript = await prisma.transcript.findUnique({ where: { videoId: video.id }, select: { confidence: true } });
  const analysis = await analyzeStream({
    state: { ...fresh, moments: [moment], sections: [fresh.sections[at >= 0 ? at : fresh.sections.length - 1]] },
    segments,
    options,
    minSec: bounds.minSec,
    maxSec: bounds.maxSec,
    target: 1,
    transcriptionConfidence: transcript?.confidence ?? 0.85,
    signal: ctx.signal,
    onProgress: (f) => void ctx.finish.report(f * 0.4),
    onDegraded: (r) => void ctx.finish.noteDegraded(r),
  });
  // The user asked for this one: it is made even if the AI would pass on it.
  const candidate = analysis.selected[0] ?? analysis.candidates[0];
  if (!candidate) throw new AppError('analysis_failed', 'Could not place a clip at that point of the stream.');

  const index = ((await prisma.clip.aggregate({ where: { projectId }, _max: { index: true } }))._max.index ?? -1) + 1;
  const style = await prisma.captionStyle.findFirst({ where: { presetKey: options.captionPreset, isSystem: true } });
  const clip = await prisma.clip.create({
    data: {
      projectId,
      index,
      // Made at the user's request, so a re-run of the analysis keeps it.
      untouched: false,
      start: candidate.start,
      end: candidate.end,
      title: candidate.title,
      description: candidate.description,
      hook: candidate.hook,
      reason: candidate.reason,
      transcript: candidate.transcript.slice(0, 20_000),
      hashtags: candidate.hashtags,
      keywords: candidate.keywords,
      aspectRatio: options.aspectRatio,
      thumbnailTime: candidate.thumbnailTime,
      status: ClipStatus.DRAFT,
      captionStyleId: style?.id ?? null,
      score: {
        create: {
          total: candidate.score.total,
          factors: candidate.score.factors,
          highlights: candidate.score.highlights,
          weights: candidate.score.weights,
          version: candidate.score.version,
        },
      },
    },
  });
  await finishOne(clip.id, fresh, ctx.finish, { reframe: true, from: 0.4 });
  return { clipId: clip.id, fetched: !reused };
}

/** A moment around a point nobody flagged: centred like the algorithm's own. */
async function syntheticMoment(
  state: VodState,
  vodTime: number,
  bounds: { minSec: number; maxSec: number },
): Promise<VodMoment> {
  const t = Math.max(0, Math.min(state.info.durationSec, vodTime));
  const length = state.mode === 'long' ? bounds.minSec : (bounds.minSec + bounds.maxSec) / 2;
  const before = state.mode === 'long' ? length / 2 : length * 0.65;
  // How busy the stream was here, from the chart, as the moment's strength.
  let strength = 0.5;
  const chart = state.chart;
  if (chart?.hype.length) {
    const i = Math.min(chart.hype.length - 1, Math.floor(t / chart.binSec));
    const max = Math.max(...chart.hype, 1);
    strength = Math.max(0.2, Math.min(1, Math.sqrt(Math.max(0, chart.hype[i]) / max)));
  }
  let chatSample: string[] = [];
  if (state.chat?.available && state.chat.key) {
    const messages = await loadChat(state.chat.key).catch(() => null);
    if (messages) chatSample = sampleChat(messages, t + (state.lagSec ?? 7));
  }
  return {
    id: `u${Date.now().toString(36)}`,
    peak: round(t),
    start: round(Math.max(0, t - before)),
    end: round(Math.min(state.info.durationSec, t - before + length)),
    strength: round(strength),
    signals: { chatZ: 0, reactionZ: 0, audioZ: 0, clipRequests: 0, consensus: 0, dominant: null },
    chapter: chapterAt(state.info.chapters, t)?.title ?? null,
    label: chapterAt(state.info.chapters, t)?.title ?? null,
    chatSample,
  };
}

/** Framing, captions and a thumbnail for one clip, as the pipeline gives every clip. */
async function finishOne(clipId: string, state: VodState, ctx: EditContext, opts: { reframe: boolean; from?: number }) {
  const from = opts.from ?? 0;
  const clip = await prisma.clip.findUniqueOrThrow({ where: { id: clipId }, include: { project: { include: { video: true } } } });
  const video = clip.project.video!;
  const options = projectOptions(clip.project.options);
  const storage = getStorage();
  const { path: localPath, cleanup } = await storage.toLocalPath(video.storageKey!);
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-vodclip-'));
  try {
    const reframe = fromJsonOr<ReframePlan | null>(clip.reframe, null);
    // A framing the user set by hand is kept (it has already moved with the clip).
    if (opts.reframe && reframe?.strategy !== 'manual' && video.width && video.height) {
      const niche = streamNiche(state);
      const editor = fromJsonOr<EditorState>(clip.editorState, {});
      // The cam found when the stream was processed: no need to look again.
      const facecam: FacecamRegion | null = editor.facecam ? { ...editor.facecam, presence: 1, bordered: true } : null;
      await frameClip({
        clip,
        localPath,
        sourceWidth: video.width,
        sourceHeight: video.height,
        options,
        profile: nicheProfile(niche.niche === 'unknown' ? 'gameplay' : niche.niche),
        facecam,
        scenes: [],
        detector: getSubjectDetector(),
        signal: ctx.signal,
        noteDegraded: ctx.noteDegraded,
      });
    }
    await ctx.report(from + (1 - from) * 0.6);
    const segments = await transcriptionService.load(video.id);
    const fresh = await prisma.clip.findUniqueOrThrow({ where: { id: clipId } });
    await captionClip(fresh, segments, getPresetConfig(options.captionPreset));
    await thumbnailClip({
      clip: fresh,
      localPath,
      workDir,
      userId: clip.project.userId,
      projectId: clip.projectId,
      signal: ctx.signal,
      noteDegraded: ctx.noteDegraded,
    });
    await ctx.report(1);
  } finally {
    await cleanup();
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

const round = (v: number) => Math.round(v * 1000) / 1000;

function fmt(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

