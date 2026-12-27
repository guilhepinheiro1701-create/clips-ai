/**
 * Editing a clip by named operations (src/lib/design/ops.ts) and reading back
 * what is on it. Made for an AI over MCP: one call takes several edits, either
 * all of them are saved or none, each call can be undone, and the timeline
 * says in words what is on screen when.
 */
import 'server-only';
import { ClipStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { captionStyleConfigSchema } from '@/lib/validation';
import { CAPTION_PRESET_MAP } from '@/lib/captions/presets';
import { captionsShown, type EditorState } from '@/lib/editor-state';
import { designMediaIds, resolveDesign, type Design } from '@/lib/design/schema';
import { applyOperations, type EditContext } from '@/lib/design/ops';
import { buildScene } from '@/lib/design/scene';
import { clipDesign } from '@/lib/design/title';
import { fromJson, fromJsonOr, toJson } from '@/lib/json';
import { pickTension, pickTrack } from '@/lib/music-moods';
import { resolveLayout } from '@/lib/layout';
import { clipRemovals, outputDuration, toOutputTime } from '@/lib/pauses';
import { round } from '@/lib/utils';
import type { AspectRatio, CaptionStyleConfig, TranscriptWord } from '@/types';
import { captionService } from './caption';
import { findClipPauses } from './clip-pauses';
import { mediaInfo } from './media';
import { requireOwnedClip } from './projects';

type OwnedClip = Awaited<ReturnType<typeof requireOwnedClip>>;

/** One state to go back to. */
interface Snapshot {
  start?: number;
  end?: number;
  editorState: unknown;
  captionOverrides: unknown;
  captions: unknown;
}
const HISTORY = 20;

const styleOf = (clip: OwnedClip) => fromJson<Partial<CaptionStyleConfig>>(clip.captionOverrides) ?? null;

export async function editClip(userId: string, clipId: string, operations: Array<Record<string, unknown>>) {
  const clip = await requireOwnedClip(clipId, userId);
  const aspect = clip.aspectRatio as AspectRatio;
  const stored = fromJsonOr<EditorState>(clip.editorState, {});
  // An edit writes what the preview shows, an old headline's new look included.
  const { design, overlays } = clipDesign(stored, aspect);
  const context: EditContext = {
    clip: { start: clip.start, end: clip.end, aspectRatio: aspect },
    state: structuredClone({ ...stored, overlays }),
    design: structuredClone(design),
    captionStyle: styleOf(clip),
    rebuildCaptions: false,
    media: async (id) => {
      const info = (await mediaInfo(userId, [id]))[id];
      if (!info) return null;
      const row = await prisma.mediaAsset.findUnique({ where: { id }, select: { shots: true, name: true } });
      return { ...info, shots: (row?.shots as number[] | null) ?? [], name: row?.name };
    },
    musicFor: async (mood) => {
      const tracks = await prisma.musicTrack.findMany({ where: { userId, storageKey: { not: '' }, moods: { isEmpty: false } }, select: { id: true, name: true, moods: true } });
      const recent = [stored.audio?.music?.trackId ?? ''];
      return (mood === 'suspense' ? pickTension(tracks, clip.id, recent) : pickTrack(tracks, mood, `${clip.id}:${mood}`, recent))?.id ?? null;
    },
    captionPreset: (key) => CAPTION_PRESET_MAP[key]?.config ?? null,
    findPauses: async (o) => (await findClipPauses(clip, o)).ranges,
    otherClip: async (id) => {
      const other = await requireOwnedClip(id, userId);
      const state = fromJsonOr<EditorState>(other.editorState, {});
      return { state, design: clipDesign(state, other.aspectRatio as AspectRatio).design, captionStyle: styleOf(other) };
    },
  };

  let results: unknown[];
  let style: Partial<CaptionStyleConfig> | null;
  let next: Design;
  try {
    results = await applyOperations(context, operations);
    next = resolveDesign(context.design);
    const p = captionStyleConfigSchema.partial().strict().nullable().safeParse(context.captionStyle);
    if (!p.success) throw new Error(`caption style: ${p.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}. Nothing was changed.`);
    style = p.data;
  } catch (err) {
    throw errors.validation((err as Error).message);
  }

  const before: Snapshot = { start: clip.start, end: clip.end, editorState: clip.editorState, captionOverrides: clip.captionOverrides, captions: context.rebuildCaptions ? clip.captions : undefined };
  const history = [...(fromJson<Snapshot[]>(clip.editHistory) ?? []), before].slice(-HISTORY);
  // Only over the state it was worked out from: a second editor saving in between is not overwritten.
  const saved = await prisma.clip.updateMany({
    where: { id: clip.id, updatedAt: clip.updatedAt },
    data: {
      editorState: toJson({ ...context.state, design: next }),
      captionOverrides: style === null ? Prisma.JsonNull : toJson(style),
      ...(context.rebuildCaptions ? { captions: Prisma.JsonNull } : {}),
      editHistory: toJson(history),
      untouched: false,
      errorMessage: null,
      // The rendered file no longer matches.
      ...(clip.status === ClipStatus.RENDERED ? { status: ClipStatus.READY } : {}),
    },
  });
  if (!saved.count) throw errors.conflict('The clip was changed by someone else at the same moment. Send the edit again.');
  return { results, undoable: history.length };
}

export async function undoEdit(userId: string, clipId: string) {
  const clip = await requireOwnedClip(clipId, userId);
  const history = fromJson<Snapshot[]>(clip.editHistory) ?? [];
  const last = history.pop();
  if (!last) throw errors.validation('There is no edit to undo.');
  const start = last.start ?? clip.start;
  const end = last.end ?? clip.end;
  // The state was laid out over the ends the clip had then: they come back with it.
  const trimmed = start !== clip.start || end !== clip.end;
  const put = (v: unknown) => (v == null ? Prisma.JsonNull : toJson(v));
  await prisma.clip.update({
    where: { id: clip.id },
    data: {
      editorState: put(last.editorState),
      captionOverrides: put(last.captionOverrides),
      start,
      end,
      ...(last.captions !== undefined ? { captions: put(last.captions) } : trimmed ? { captions: Prisma.JsonNull } : {}),
      editHistory: toJson(history),
      ...(clip.status === ClipStatus.RENDERED ? { status: ClipStatus.READY } : {}),
    },
  });
  return { undone: true, undoable: history.length };
}

/** Everything on a clip, in words and seconds. */
export async function clipTimeline(userId: string, clipId: string) {
  const clip = await requireOwnedClip(clipId, userId);
  const state = fromJsonOr<EditorState>(clip.editorState, {});
  const aspect = clip.aspectRatio as AspectRatio;
  const { design, overlays } = clipDesign(state, aspect);
  const duration = clip.end - clip.start;
  const removed = state.pauses?.enabled ? clipRemovals(state.pauses.ranges, clip.start, clip.end) : [];
  const musicId = state.audio?.music?.trackId;
  const ids = [...new Set([...designMediaIds(design), ...(musicId ? [musicId] : [])])];
  const [media, names, cues, words] = await Promise.all([
    mediaInfo(userId, ids),
    prisma.mediaAsset.findMany({ where: { userId, id: { in: ids } }, select: { id: true, name: true } }),
    captionService.resolveCues(clip.id),
    spokenWords(clip),
  ]);
  const name = Object.fromEntries(names.map((n) => [n.id, n.name]));
  const layout = resolveLayout(state.layout, aspect, clip.project.video?.width ?? 0, clip.project.video?.height ?? 0);
  const scene = buildScene({ design, aspectRatio: aspect, layout, duration, removed, media });
  const outLen = outputDuration(duration, removed) / design.speed;
  const clipT = (t: number) => round(t - clip.start, 2);

  const missing = ids.filter((id) => !media[id]);
  const gaps = layout.kind === 'react' ? uncovered(scene.broll, scene.duration) : [];
  const warnings = [
    ...missing.map((id) => `media ${id} is missing or not ready: what uses it is not drawn`),
    ...gaps.map((g) => `the b-roll panel is empty from ${round(g.a, 1)} to ${round(g.b, 1)} s (after cuts)`),
    ...(overlays.length ? [`${overlays.length} text overlay(s) made in the web editor are drawn too`] : []),
  ];

  return {
    clip: { id: clip.id, project_id: clip.projectId, title: clip.title, status: clip.status, aspect_ratio: aspect, source_start: clip.start, source_end: clip.end },
    time: {
      duration_sec: round(duration, 2),
      finished_duration_sec: round(outLen, 2),
      speed: design.speed,
      note: 'Every time in an edit is clip seconds: 0 is the clip\'s start in the source, before cuts and speed. view_clip shows finished-video seconds.',
    },
    layout: state.layout ?? { kind: 'full' },
    layers: design.layers.map((l, z) => ({ z, ...l, ...('mediaId' in l ? { media_name: name[l.mediaId] ?? null } : {}) })),
    broll: design.broll.map((b) => ({ ...b, media_name: name[b.mediaId] ?? null })),
    look: design.look,
    broll_look: design.brollLook,
    effects: design.effects,
    zooms: { auto: !state.autoZoomOff, punches: state.autoZoomOff ? [] : state.autoZoom?.punches ?? [], constant: state.zoom ?? 1 },
    sounds: design.sounds,
    music: state.audio?.music ? { ...state.audio.music, name: name[state.audio.music.trackId] ?? null } : null,
    voice: { ...design.voice, ...Object.fromEntries(Object.entries(state.audio ?? {}).filter(([k]) => k !== 'music')) },
    cuts: removed.map((r) => ({ start: round(r.start, 2), end: round(r.end, 2) })),
    progress_bar: design.progress,
    captions: {
      shown: captionsShown(state, fromJson<{ captions?: boolean }>(clip.project.options)),
      style_changes: styleOf(clip),
      cues: cues.map((c, index) => ({ index, start: round(c.start, 2), end: round(c.end, 2), text: c.text })),
    },
    /** What is said when, to place things on the word: "word@second" in clip seconds. */
    speech: words.map((w) => `${w.w.trim()}@${clipT(w.s)}`).join(' '),
    speech_lines: speechLines(words, clip.start, removed),
    undoable: (fromJson<Snapshot[]>(clip.editHistory) ?? []).length,
    warnings,
  };
}

function uncovered(broll: Array<{ a: number; b: number }>, duration: number) {
  const gaps: Array<{ a: number; b: number }> = [];
  let at = 0;
  for (const s of [...broll].sort((x, y) => x.a - y.a)) {
    if (s.a > at + 0.1) gaps.push({ a: at, b: s.a });
    at = Math.max(at, s.b);
  }
  if (duration > at + 0.1) gaps.push({ a: at, b: duration });
  return gaps.slice(0, 10);
}

async function spokenWords(clip: OwnedClip): Promise<TranscriptWord[]> {
  const segments = await prisma.transcriptSegment.findMany({
    where: { transcript: { videoId: clip.project.video?.id ?? '' }, end: { gt: clip.start }, start: { lt: clip.end } },
    orderBy: { index: 'asc' },
  });
  return segments.flatMap((s) => fromJson<TranscriptWord[]>(s.words) ?? []).filter((w) => w.s >= clip.start - 0.05 && w.e <= clip.end + 0.05);
}

/** Phrases split at pauses: where a new image or shot falls naturally. */
function speechLines(words: TranscriptWord[], clipStart: number, removed: Array<{ start: number; end: number }>) {
  const lines: Array<{ start: number; end: number; finished_at: number; text: string }> = [];
  let from = 0;
  words.forEach((w, i) => {
    const next = words[i + 1];
    if (next && next.s - w.e < 0.35 && !/[.!?…]$/.test(w.w.trim()) && i - from < 14) return;
    const a = words[from]!.s - clipStart;
    lines.push({ start: round(a, 2), end: round(w.e - clipStart, 2), finished_at: round(toOutputTime(a, removed), 2), text: words.slice(from, i + 1).map((x) => x.w.trim()).join(' ') });
    from = i + 1;
  });
  return lines;
}
