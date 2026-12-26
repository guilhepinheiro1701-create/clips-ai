/**
 * Automatic reframing of one clip: detect the subject over the clip's range
 * and plan the crop. Shared by the editor's "auto" button and by the renderer,
 * which re-plans a plan that no longer covers the clip (see `isPlanStale`).
 */
import 'server-only';
import { getSubjectDetector } from '@/video/subject';
import { SaliencySubjectDetector } from '@/video/saliency';
import { planReframe } from '@/video/reframe';
import { insideRegion } from '@/video/facecam';
import { detectSceneCuts, pictureJumps, snapToJumps, type PictureJump } from '@/video/ffmpeg';
import { CommandCancelledError } from '@/video/process';
import type { LayoutRect } from '@/lib/layout';
import type { AspectRatio, DetectedFace, ReframePlan } from '@/types';

/** How far a coarse scene cut can be from the real one. */
export const CUT_REACH = 0.25;

export interface AutoReframeInput {
  /** Local path of the source video. */
  filePath: string;
  sourceWidth: number;
  sourceHeight: number;
  aspectRatio: AspectRatio;
  start: number;
  end: number;
  smoothing?: number;
  /** A webcam overlay with a panel of its own: faces inside it are not the subject. */
  facecam?: LayoutRect | null;
  signal?: AbortSignal;
}

export async function autoReframe(input: AutoReframeInput): Promise<{ plan: ReframePlan; detections: number; jumps: PictureJump[] }> {
  const detectInput = {
    filePath: input.filePath,
    start: input.start,
    duration: Math.max(0.5, input.end - input.start),
    fps: 2,
    signal: input.signal,
  };
  let detections = await getSubjectDetector().detect(detectInput);
  const cam = input.facecam;
  if (cam) {
    const outsideCam = (d: DetectedFace) => !insideRegion(d.x + d.w / 2, d.y + d.h / 2, cam, input.sourceWidth, input.sourceHeight);
    detections = detections.filter(outsideCam);
    // A gameplay capture: the only face was the streamer's, in the cam. Follow
    // what moves in the game instead (the player, the action) rather than
    // falling back to a dead centre crop.
    const sampled = new Set(detections.map((d) => d.t)).size;
    const expected = Math.max(1, Math.round((input.end - input.start) * 2));
    if (sampled < expected * 0.25) {
      detections = (await new SaliencySubjectDetector().detect(detectInput)).filter(outsideCam);
    }
  }

  // Frame each camera shot on its own, as the pipeline does: without the cuts
  // the crop glides across a cut and sits on the wall where the last shot's
  // face used to be.
  let sceneCuts: number[] = [];
  let jumps: PictureJump[] = [];
  try {
    sceneCuts = await detectSceneCuts(input.filePath, input.start, detectInput.duration, { signal: input.signal });
    jumps = await pictureJumps(input.filePath, input.start, detectInput.duration, { signal: input.signal });
    sceneCuts = [...new Set(snapToJumps(sceneCuts, jumps, CUT_REACH))];
  } catch (err) {
    if (err instanceof CommandCancelledError) throw err;
  }

  const plan = planReframe({
    aspectRatio: input.aspectRatio,
    sourceWidth: input.sourceWidth,
    sourceHeight: input.sourceHeight,
    detections,
    start: input.start,
    end: input.end,
    smoothing: input.smoothing,
    sceneCuts,
  });

  return { plan, detections: detections.length, jumps };
}
