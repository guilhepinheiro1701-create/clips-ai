/**
 * A clip made by hand: any stretch of a project's source, finished as the
 * pipeline finishes its own (framing, zooms, title, thumbnail). The project
 * does not have to be analysed: an uploaded video can be edited as it is.
 */
import 'server-only';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ClipStatus } from '@prisma/client';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { nicheProfile, type Niche } from '@/ai/niche';
import { wordsBetween } from '@/ai/edges';
import { spoken } from './clip-words';
import { autoMusic } from './music-library';
import { EMPTY_DESIGN } from '@/lib/design/schema';
import { titleLayer } from '@/lib/design/title';
import { stripMarks } from '@/lib/design/text';
import type { EditorState } from '@/lib/editor-state';
import { fromJsonOr, toJson } from '@/lib/json';
import { getStorage } from '@/storage';
import { DEFAULT_PROCESSING_OPTIONS, type AspectRatio, type ProcessingOptions } from '@/types';
import { sectionAt } from '@/vod/clock';
import { streamNiche } from '@/vod/analyze';
import { readVodState } from '@/vod/state';
import { getSubjectDetector } from '@/video/subject';
import { frameClip, thumbnailClip } from '@/workers/clip-finish';
import { requireOwnedProject } from './projects';
import { transcriptionService } from './transcription';

export interface NewClip {
  start: number;
  end: number;
  title?: string;
  /** Text on screen; null for none, omitted for the clip's title. */
  onScreenTitle?: string | null;
  keywords?: string[];
  aspectRatio?: AspectRatio;
}

export async function createClip(userId: string, projectId: string, input: NewClip): Promise<string> {
  const project = await requireOwnedProject(projectId, userId);
  const video = await prisma.video.findUnique({ where: { projectId } });
  if (!video?.storageKey) throw errors.validation('The project has no video yet: import one and wait for the download.');
  const { start } = input;
  const end = video.durationSec ? Math.min(input.end, video.durationSec) : input.end;
  if (end - start < 0.5) throw errors.validation(`A clip needs at least half a second inside the video (${video.durationSec.toFixed(1)} s long).`);
  const vod = readVodState(video.vod);
  const section = vod?.sections.length ? sectionAt(vod.sections, start) : null;
  if (vod?.sections.length && (!section || start < section.start - 0.05 || end > section.end + 0.05)) {
    throw errors.validation('That stretch crosses parts of the stream that were not downloaded together.');
  }

  const options: ProcessingOptions = { ...DEFAULT_PROCESSING_OPTIONS, ...fromJsonOr<Partial<ProcessingOptions>>(project.options, {}), ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}) };
  const segments = await transcriptionService.load(video.id);
  const words = wordsBetween(segments, start, end);
  const [last, sibling] = await Promise.all([
    prisma.clip.aggregate({ where: { projectId }, _max: { index: true } }),
    // The cam sits where it sat in the project's other clips.
    prisma.clip.findFirst({ where: { projectId, untouched: true }, select: { editorState: true } }),
  ]);
  const cam = fromJsonOr<EditorState>(sibling?.editorState, {}).facecam ?? null;
  const title = stripMarks(input.title ?? '').trim().slice(0, 200) || `Clip ${(last._max.index ?? -1) + 2}`;
  const onScreen = input.onScreenTitle === undefined ? input.title ?? '' : input.onScreenTitle ?? '';
  const layer = onScreen ? titleLayer(onScreen, options.aspectRatio) : null;

  const said = spoken(words);
  const music = options.music !== false ? await autoMusic(userId, { text: `${title} ${said.transcript}`, seed: `${projectId}:${start}` }) : null;

  const clip = await prisma.clip.create({
    data: {
      projectId, start, end, title,
      index: (last._max.index ?? -1) + 1,
      ...said,
      keywords: input.keywords ?? [],
      aspectRatio: options.aspectRatio,
      thumbnailTime: start + Math.min(1.5, (end - start) * 0.2),
      status: ClipStatus.READY,
      ...(layer || music ? { editorState: toJson({ ...(layer ? { design: { ...EMPTY_DESIGN, layers: [layer] } } : {}), ...(music ? { audio: { music } } : {}) }) } : {}),
      score: { create: { total: 0, factors: {}, highlights: [], weights: {}, version: 'v1' } },
    },
  });

  // Anything below failing costs its polish, not the clip.
  const note = (reason: string) => console.warn('[new-clip]', reason);
  const local = await getStorage().toLocalPath(video.storageKey);
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'clipforge-newclip-'));
  try {
    if (video.width && video.height) {
      const niche: Niche | 'unknown' = vod ? streamNiche(vod).niche : 'unknown';
      await frameClip({
        clip, userId, localPath: local.path, sourceWidth: video.width, sourceHeight: video.height, options,
        // Zooms need a profile; talk's is the gentle one.
        profile: nicheProfile(niche === 'unknown' ? (vod || cam ? 'gameplay' : 'podcast') : niche),
        facecam: cam ? { ...cam, presence: 1, bordered: true } : null,
        scenes: [], words, detector: getSubjectDetector(), noteDegraded: note,
      }).catch((err: Error) => note(err.message));
    }
    await thumbnailClip({ clip, localPath: local.path, workDir, userId, projectId, noteDegraded: note }).catch((err: Error) => note(err.message));
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
    await local.cleanup();
  }
  return clip.id;
}
