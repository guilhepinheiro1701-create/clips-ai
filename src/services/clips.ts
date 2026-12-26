/**
 * Clip read models.
 */
import { plainWords } from '@/lib/clean-text';
import type { EditorState } from '@/lib/editor-state';
import 'server-only';
import { Prisma } from '@prisma/client';
import type { CaptionCue, ReframePlan, ScoreBreakdown } from '@/types';
import { fromJson } from '@/lib/json';
import { inPortuguese } from '@/lib/errors-pt';

export const clipSelect = {
  id: true,
  projectId: true,
  project: { select: { name: true } },
  index: true,
  status: true,
  start: true,
  end: true,
  title: true,
  description: true,
  hook: true,
  reason: true,
  momentKind: true,
  transcript: true,
  hashtags: true,
  keywords: true,
  aspectRatio: true,
  reframe: true,
  captions: true,
  captionStyleId: true,
  captionOverrides: true,
  thumbnailKey: true,
  thumbnailTime: true,
  editorState: true,
  selected: true,
  favoritedAt: true,
  errorMessage: true,
  createdAt: true,
  updatedAt: true,
  score: {
    select: { total: true, factors: true, highlights: true, weights: true, version: true },
  },
  renderJobs: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: {
      id: true,
      status: true,
      progress: true,
      aspectRatio: true,
      outputKey: true,
      sizeBytes: true,
      durationSec: true,
      errorMessage: true,
      finishedAt: true,
    },
  },
} satisfies Prisma.ClipSelect;

export type ClipRow = Prisma.ClipGetPayload<{ select: typeof clipSelect }>;

export function toClipDto(row: ClipRow) {
  const render = row.renderJobs[0] ?? null;
  return {
    id: row.id,
    projectId: row.projectId,
    projectName: row.project.name,
    index: row.index,
    status: row.status,
    start: row.start,
    end: row.end,
    durationSec: Math.max(0, row.end - row.start),
    title: plainWords(row.title, 'title'),
    description: plainWords(row.description, 'description'),
    hook: plainWords(row.hook),
    reason: row.reason,
    momentKind: row.momentKind,
    transcript: row.transcript,
    hashtags: row.hashtags,
    keywords: row.keywords,
    aspectRatio: row.aspectRatio,
    reframe: fromJson<ReframePlan>(row.reframe) ?? null,
    captions: fromJson<CaptionCue[]>(row.captions) ?? [],
    captionStyleId: row.captionStyleId,
    captionOverrides: row.captionOverrides ?? null,
    thumbnailKey: row.thumbnailKey,
    thumbnailTime: row.thumbnailTime,
    editorState: fromJson<EditorState>(row.editorState) ?? {},
    selected: row.selected,
    favorite: row.favoritedAt !== null,
    favoritedAt: row.favoritedAt,
    errorMessage: inPortuguese(row.errorMessage),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    score: row.score
      ? ({
          total: row.score.total,
          factors: row.score.factors,
          highlights: row.score.highlights,
          weights: row.score.weights,
          version: row.score.version,
        } as unknown as ScoreBreakdown)
      : null,
    render: render
      ? { ...render, sizeBytes: Number(render.sizeBytes) }
      : null,
  };
}

export type ClipDto = ReturnType<typeof toClipDto>;
