/**
 * What every generated clip gets once its boundaries are set: a reframe
 * plan, a planned auto-zoom, the facecam split, captions and a thumbnail.
 *
 * The pipeline runs these over all the clips of a run; the VOD edit job runs
 * them over the one clip it just made or moved. Same code, so a clip added
 * from the stream timeline is indistinguishable from one the analysis made.
 */
import path from 'node:path';
import { ClipStatus, type Clip } from '@prisma/client';
import { prisma } from '@/lib/db';
import { getStorage, storageKeys } from '@/storage';
import { extractFrame, pictureJumps, snapToJumps } from '@/video/ffmpeg';
import type { getSubjectDetector } from '@/video/subject';
import { insideRegion, type FacecamRegion } from '@/video/facecam';
import { planReframe } from '@/video/reframe';
import { CUT_REACH } from '@/services/reframe';
import { sampleAudioEnergy } from '@/video/audio-energy';
import { CommandCancelledError } from '@/video/process';
import { planAutoZoom, type ZoomPlan, type ZoomStyle } from '@/ai/zoom';
import { autoZoomEnabled } from '@/lib/user-settings';
import { ZOOM_STRENGTH_SCALE } from '@/lib/preset-params';
import type { nicheProfile } from '@/ai/niche';
import { DEFAULT_CAM_SHARE, layoutSupported } from '@/lib/layout';
import { fromJsonOr } from '@/lib/json';
import { buildClipCaptions } from '@/lib/captions/build';
import type { CaptionStyleConfig, ProcessingOptions, Scene, TranscriptSegmentData, TranscriptWord } from '@/types';

type Detector = ReturnType<typeof getSubjectDetector>;
type Profile = ReturnType<typeof nicheProfile> | null;

/** The editor state a found facecam turns into: the cam kept, and a split where the aspect allows. */
export function facecamLayoutState(facecam: FacecamRegion | null, aspectRatio: ProcessingOptions['aspectRatio']) {
  if (!facecam) return {};
  const cam = { x: facecam.x, y: facecam.y, w: facecam.w, h: facecam.h };
  return {
    facecam: cam,
    ...(layoutSupported(aspectRatio)
      ? { layout: { kind: 'split', cam, camShare: DEFAULT_CAM_SHARE, camPosition: 'top' } }
      : {}),
  };
}

export async function frameClip(input: {
  clip: Pick<Clip, 'id' | 'start' | 'end' | 'editorState'>;
  /** The project owner, whose Settings may switch auto-zoom off. */
  userId: string;
  localPath: string;
  sourceWidth: number;
  sourceHeight: number;
  options: ProcessingOptions;
  profile: Profile;
  facecam: FacecamRegion | null;
  scenes: Scene[];
  /** The transcript's words (source seconds): auto-zoom punches on sentence ends where the voice stays level. */
  words?: TranscriptWord[];
  detector: Detector;
  signal?: AbortSignal;
  noteDegraded: (reason: string) => Promise<void> | void;
}): Promise<void> {
  const { clip, localPath, sourceWidth, sourceHeight, options, profile, facecam, detector } = input;

  let detections: Awaited<ReturnType<Detector['detect']>> = [];
  const duration = clip.end - clip.start;
  const [aw, ah] = options.aspectRatio.split(':').map(Number);
  // Same shape out as in (a 16:9 long video from a 16:9 stream): the frame
  // is the whole picture and there is nothing to track.
  const sameShape = Math.abs(aw / ah - sourceWidth / sourceHeight) < 0.02;
  try {
    if (!sameShape) {
      detections = await detector.detect({
        filePath: localPath,
        start: clip.start,
        duration,
        // About 180 frames whatever the length: twice a second for a Short,
        // every few seconds for a long video, whose framing moves slowly anyway.
        fps: Math.max(0.1, Math.min(2, 180 / Math.max(1, duration))),
        signal: input.signal,
      });
    }
  } catch (err) {
    if (err instanceof CommandCancelledError) throw err;
    await input.noteDegraded(`Subject detection failed for one clip (${(err as Error).message}) — that clip uses a centred crop.`);
  }

  // The cam has a panel of its own; the crop follows everything else.
  if (facecam) detections = detections.filter((d) => !insideRegion(d.x + d.w / 2, d.y + d.h / 2, facecam, sourceWidth, sourceHeight));

  // A talking head and a gameplay capture want opposite tracking: one
  // should hold still and ignore small movement, the other has to keep up
  // or it frames the wrong half of the screen.
  const framing = profile?.reframe ?? null;
  // The analysis found the cuts to a fifth of a second; the crop needs the frame.
  let sceneCuts = input.scenes.map((s) => s.start).filter((t) => t > clip.start && t < clip.end);
  // A long video would be decoded whole for this: the coarse times do there.
  if (sceneCuts.length && !sameShape && duration <= 180) {
    try {
      sceneCuts = [...new Set(snapToJumps(sceneCuts, await pictureJumps(localPath, clip.start, duration, { signal: input.signal }), CUT_REACH))];
    } catch (err) {
      if (err instanceof CommandCancelledError) throw err;
    }
  }
  const plan = planReframe({
    aspectRatio: options.aspectRatio,
    sourceWidth,
    sourceHeight,
    detections,
    start: clip.start,
    end: clip.end,
    ...(framing ? { smoothing: framing.responsiveness, tolerancePx: framing.tolerancePx } : {}),
    sceneCuts,
  });

  // Plan the punch-ins from the clip's own loudness. Failing here costs the
  // zoom, not the clip, so it never takes the render down with it.
  let autoZoom: ZoomPlan | null = null;
  if (profile && options.autoZoom !== false && options.zoomStrength !== 'off' && (await autoZoomEnabled(input.userId))) {
    try {
      const envelope = await sampleAudioEnergy({
        filePath: localPath,
        start: clip.start,
        duration: clip.end - clip.start,
        signal: input.signal,
      });
      const planned = planAutoZoom({
        start: clip.start,
        end: clip.end,
        envelope: { ...envelope, startSec: clip.start },
        style: scaleZoom(profile.zoom, ZOOM_STRENGTH_SCALE[options.zoomStrength ?? 'normal']),
        sceneCuts: input.scenes.map((s) => s.start),
        words: input.words,
      });
      if (planned.keyframes.length) autoZoom = planned;
    } catch (err) {
      if (err instanceof CommandCancelledError) throw err;
      await input.noteDegraded(`Auto-zoom could not be planned for one clip (${(err as Error).message}) — it renders without it.`);
    }
  }

  // The cam region is kept even when the layout is full frame, so the editor
  // can offer the split without detecting again.
  const layoutState = facecamLayoutState(facecam, options.aspectRatio);
  await prisma.clip.update({
    where: { id: clip.id },
    data: {
      reframe: plan as unknown as object,
      ...(autoZoom || facecam
        ? {
            editorState: {
              ...fromJsonOr<Record<string, unknown>>(clip.editorState, {}),
              ...(autoZoom ? { autoZoom: { keyframes: autoZoom.keyframes, punches: autoZoom.punches } } : {}),
              ...layoutState,
            } as unknown as object,
          }
        : {}),
    },
  });
}

export async function captionClip(
  clip: Pick<Clip, 'id' | 'start' | 'end' | 'keywords'>,
  segments: TranscriptSegmentData[],
  style: CaptionStyleConfig,
): Promise<void> {
  const cues = buildClipCaptions(segments, clip.start, clip.end, style, { keywords: clip.keywords });
  await prisma.clip.update({ where: { id: clip.id }, data: { captions: cues as unknown as object } });
}

/** A thumbnail from the clip's chosen frame. A failure leaves the clip ready without one. */
export async function thumbnailClip(input: {
  clip: Pick<Clip, 'id' | 'start' | 'thumbnailTime'>;
  localPath: string;
  workDir: string;
  userId: string;
  projectId: string;
  signal?: AbortSignal;
  noteDegraded: (reason: string) => Promise<void> | void;
}): Promise<void> {
  const { clip } = input;
  const framePath = path.join(input.workDir, `clip-${clip.id}.jpg`);
  try {
    await extractFrame(input.localPath, framePath, clip.thumbnailTime || clip.start + 1, { width: 640, signal: input.signal });
    const key = storageKeys.clip(input.userId, input.projectId, clip.id, 'thumb.jpg');
    await getStorage().putFile(key, framePath, 'image/jpeg');
    await prisma.clip.update({ where: { id: clip.id }, data: { thumbnailKey: key, status: ClipStatus.READY } });
  } catch (err) {
    if (err instanceof CommandCancelledError) throw err;
    // A missing thumbnail must not hold back a perfectly good clip.
    await prisma.clip.update({ where: { id: clip.id }, data: { status: ClipStatus.READY } });
    await input.noteDegraded(`Thumbnail generation failed for one clip: ${(err as Error).message}`);
  }
}

/** A zoom style made gentler (scale < 1) or harder (> 1): how far it punches in, and how often. */
export function scaleZoom(style: ZoomStyle, scale: number): ZoomStyle {
  if (scale === 1) return style;
  return {
    ...style,
    maxZoom: 1 + (style.maxZoom - 1) * scale,
    maxCoverage: Math.min(0.6, style.maxCoverage * Math.max(0.5, scale)),
    minGapSec: style.minGapSec / Math.max(0.5, scale),
    ...(style.maxQuietSec ? { maxQuietSec: style.maxQuietSec / Math.max(0.5, scale) } : {}),
  };
}
