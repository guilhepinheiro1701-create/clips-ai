/**
 * A clip being edited away from the site (the phone's editor).
 *
 * The phone keeps one draft, shaped exactly like the PATCH that saves it, and
 * changes plain fields itself. What needs the timing rules, the transcript or
 * the source (a trim, a cue split, a plan of footage) is asked for here as an
 * operation on the draft, run by the functions the site's editor uses. Nothing
 * here saves: the draft is saved by PATCH /api/clips/[id].
 */
import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { AppError, errors } from '@/lib/errors';
import { fromJson, fromJsonOr } from '@/lib/json';
import { resolveAudioSettings } from '@/lib/audio-settings';
import { insertCue, mergeCues, moveCue, normalizeCues, shiftCues, splitCue, updateCueText } from '@/lib/captions/operations';
import { layerArt } from '@/lib/design/art';
import { blurSigma, SHAKE_ZOOM } from '@/lib/design/effects';
import { lookColorMatrix, LOOKS, resolveLook } from '@/lib/design/look';
import { planBroll } from '@/lib/design/ops';
import { buildScene, type MediaInfo } from '@/lib/design/scene';
import { ANIMATIONS, EFFECTS, EMPTY_DESIGN, resolveDesign, shiftDesign, textLayerSchema, type Look } from '@/lib/design/schema';
import { resolveTextStyle, TEXT_PRESETS } from '@/lib/design/text';
import { clipDesign, TITLE_ID, titleLayer } from '@/lib/design/title';
import { EFFECT_WORDS, FOLLOW_WORDS, LOOK_WORDS, MOTION_WORDS, SHAPE_WORDS, SOUND_WORDS } from '@/lib/design/words';
import { captionsShown, type EditorState } from '@/lib/editor-state';
import { DEFAULT_CAM_SHARE, DEFAULT_REACT_SHARE, FULL_LAYOUT, gameCrop, layoutSupported, reactPanels, resolveLayout, splitPanels, type LayoutRect } from '@/lib/layout';
import { duckAmount, musicGain, musicSpeechRanges } from '@/lib/music';
import { overlayLines } from '@/lib/overlay-text';
import { clipRemovals, DEFAULT_MIN_PAUSE_SEC, toOutputTime } from '@/lib/pauses';
import { dbToGain, SFX_FILES, SFX_NAMES, sfxInOutput } from '@/lib/sfx';
import { autoZoomEnabled } from '@/lib/user-settings';
import { clamp, round } from '@/lib/utils';
import { layoutRectSchema, updateClipSchema } from '@/lib/validation';
import { factorWord, highlightWord, KIND_WORDS } from '@/lib/words';
import { ZOOM_ANCHOR_Y } from '@/lib/zoom-curve';
import { isMomentKind } from '@/ai/moment-kinds';
import { getStorage } from '@/storage';
import { ASPECT_DIMENSIONS, SCORE_FACTORS, STREAM_SCORE_FACTORS, type AspectRatio, type CaptionCue, type ReframePlan, type RenderSpec } from '@/types';
import { hasFfmpeg } from '@/video/ffmpeg';
import { loadSharp } from '@/video/layer-art';
import { cropSizeFor, manualPlan } from '@/video/reframe';
import { sectionAt } from '@/vod/clock';
import { readVodState } from '@/vod/state';
import { captionService } from './caption';
import { clipSelect, toClipDto } from './clips';
import { listMedia, mediaDto } from './media';
import type { requireOwnedClip } from './projects';
import { autoReframe } from './reframe';
import { renderingService, type ClipDraft } from './rendering';

type OwnedClip = Awaited<ReturnType<typeof requireOwnedClip>>;

/** The PATCH body with everything an edit decides in it. */
const patch = updateClipSchema.pick({
  title: true, description: true, hook: true, hashtags: true, thumbnailTime: true,
  start: true, end: true, aspectRatio: true, captions: true, captionOverrides: true, reframe: true, editorState: true,
});
export const draftSchema = patch
  .required({ start: true, end: true, aspectRatio: true, captions: true, editorState: true })
  // An empty title is fine while it is being typed.
  .extend({ title: z.string().max(200).optional(), reframe: patch.shape.reframe.default(null), captionOverrides: patch.shape.captionOverrides.default(null) })
  .refine((d) => d.end - d.start >= 0.5, 'A clip must be at least half a second long.');
export type Draft = z.infer<typeof draftSchema>;

const sec = z.number().min(0).max(86_400);
const index = z.number().int().min(0).max(2000);
export const operationSchema = z.discriminatedUnion('type', [
  /** Move the clip's edges, source seconds. */
  z.object({ type: z.literal('trim'), start: sec, end: sec }),
  z.object({ type: z.literal('split'), index, time: sec }),
  z.object({ type: z.literal('merge'), index }),
  z.object({ type: z.literal('insert'), time: sec }),
  z.object({ type: z.literal('move'), index, start: sec, end: sec }),
  z.object({ type: z.literal('text'), index, text: z.string().trim().min(1).max(2000) }),
  /** The cues again, from the transcript. */
  z.object({ type: z.literal('respeak') }),
  /** Frame whoever is on screen, over the draft's own range. */
  z.object({ type: z.literal('track'), facecam: layoutRectSchema.nullable().default(null) }),
  /** One fixed frame around a point of the source, 0-1. */
  z.object({ type: z.literal('center'), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  z.object({ type: z.literal('title'), text: z.string().max(500) }),
  /** Footage in turns over the whole clip. */
  z.object({ type: z.literal('footage'), mediaIds: z.array(z.string().max(60)).min(1).max(40), every: z.number().min(0.5).max(60) }),
]);
export type Operation = z.infer<typeof operationSchema>;

/** Cues for the seconds a trim brought back, which the draft has no words for. */
export async function spokenCues(clipId: string, start: number, end: number, gaps: Array<{ start: number; end: number }>, style: ClipDraft['captionOverrides']): Promise<CaptionCue[]> {
  const wanted = gaps.filter((g) => g.end - g.start > 0.2);
  if (!wanted.length) return [];
  const full = { ...(await captionService.resolveStyle(clipId)), ...style };
  const cues = await captionService.deriveCues(clipId, start, end, full);
  // Whole cues only: one that starts before the gap ends is already in the draft.
  return cues.filter((c) => wanted.some((g) => c.start + start >= g.start - 0.05 && c.end + start <= g.end + 0.05));
}

export async function applyOperation(clip: OwnedClip, draft: Draft, op: Operation, signal?: AbortSignal): Promise<Draft> {
  const length = draft.end - draft.start;
  const cues = draft.captions as CaptionCue[];
  const design = draft.editorState.design ? resolveDesign(draft.editorState.design) : EMPTY_DESIGN;
  const withCues = (captions: CaptionCue[]): Draft => ({ ...draft, captions });
  const withDesign = (next: typeof design): Draft => ({ ...draft, editorState: { ...draft.editorState, design: next } });
  const video = clip.project.video;

  switch (op.type) {
    case 'trim': {
      const bounds = await trimBounds(clip);
      const start = round(clamp(op.start, bounds.min, bounds.max - 0.5), 3);
      const end = round(clamp(op.end, start + 0.5, bounds.max), 3);
      const kept = shiftCues(cues, draft.start - start, end - start);
      const back = await spokenCues(clip.id, start, end, [{ start, end: draft.start }, { start: draft.end, end }], draft.captionOverrides as ClipDraft['captionOverrides']);
      return {
        ...draft,
        start,
        end,
        captions: normalizeCues([...kept, ...back], end - start),
        editorState: { ...draft.editorState, design: shiftDesign(design, start - draft.start, end - start) },
      };
    }
    case 'split': return withCues(splitCue(cues, op.index, op.time));
    case 'merge': return withCues(mergeCues(cues, op.index));
    case 'insert': return withCues(insertCue(cues, op.time, length));
    case 'move': return withCues(moveCue(cues, op.index, op.start, op.end, length));
    case 'text': return withCues(updateCueText(cues, op.index, op.text));
    case 'respeak': {
      const style = { ...(await captionService.resolveStyle(clip.id)), ...(draft.captionOverrides as ClipDraft['captionOverrides']) };
      return withCues(await captionService.deriveCues(clip.id, draft.start, draft.end, style));
    }
    case 'title': {
      const old = design.layers.find((l) => l.id === TITLE_ID && l.kind === 'text');
      if (!op.text.trim()) return withDesign({ ...design, layers: design.layers.filter((l) => l.id !== TITLE_ID) });
      if (old) return withDesign({ ...design, layers: design.layers.map((l) => (l === old ? textLayerSchema.parse({ ...old, text: op.text.trim() }) : l)) });
      const title = titleLayer(op.text, draft.aspectRatio as AspectRatio);
      return title ? withDesign({ ...design, layers: [...design.layers, title] }) : draft;
    }
    case 'footage': {
      const rows = await listMedia(clip.project.userId, { ids: op.mediaIds });
      const items = rows
        .filter((m) => m.status === 'ready' && (m.kind === 'video' || m.kind === 'image'))
        .map((m) => ({ id: m.id, info: { kind: m.kind as MediaInfo['kind'], width: m.width, height: m.height, durationSec: m.durationSec, hasAudio: m.hasAudio, shots: (m.shots as number[] | null) ?? [] } }));
      if (!items.length) throw errors.validation('Choose at least one ready video or picture.');
      const stamp = Date.now().toString(36);
      return withDesign({ ...design, broll: planBroll(items, { start: 0, end: length, every: op.every }).map((b, i) => ({ ...b, id: `b-${stamp}${i}` })) });
    }
    case 'center':
    case 'track': {
      if (!video?.width || !video.height) throw errors.validation('The source video dimensions are unknown. Re-run the analysis first.');
      const aspect = draft.aspectRatio as AspectRatio;
      if (op.type === 'center') return { ...draft, reframe: manualPlan(video.width, video.height, aspect, op.x, op.y, draft.start) };
      if (!(await hasFfmpeg())) throw new AppError('ffmpeg_unavailable', 'ffmpeg is required to detect the subject.');
      if (!video.storageKey) throw errors.validation('The source video is missing from storage.');
      const { path, cleanup } = await getStorage().toLocalPath(video.storageKey);
      try {
        const { plan } = await autoReframe({
          filePath: path, sourceWidth: video.width, sourceHeight: video.height, aspectRatio: aspect,
          start: draft.start, end: draft.end, facecam: op.facecam, signal,
        });
        return { ...draft, reframe: plan };
      } finally {
        await cleanup();
      }
    }
  }
}

/** How far the clip's edges may go: the source, or the stretch of a stream downloaded around it. */
async function trimBounds(clip: OwnedClip) {
  const video = clip.project.video;
  const vod = readVodState(video?.vod);
  const section = vod?.sections.length ? sectionAt(vod.sections, clip.start) : null;
  return { min: section?.start ?? 0, max: section?.end ?? (video?.durationSec || clip.end), section, vod };
}

const matrixOf = (look: Partial<Look> | null | undefined) => {
  const full = resolveLook(look);
  return full ? { matrix: lookColorMatrix(full).split(' ').map(Number), vignette: full.vignette } : null;
};

/** Values ten times a second: what a curve sounds like without its formula. */
const sampled = (duration: number, value: (t: number) => number) =>
  Array.from({ length: Math.min(6000, Math.ceil(duration * 10) + 1) }, (_, i) => round(value(i / 10), 3));

const toSpecDraft = (d: Draft): ClipDraft => ({
  start: d.start,
  end: d.end,
  aspectRatio: d.aspectRatio as AspectRatio,
  captions: d.captions as CaptionCue[],
  captionOverrides: d.captionOverrides as ClipDraft['captionOverrides'],
  reframe: d.reframe as ReframePlan | null,
  editorState: d.editorState as ClipDraft['editorState'],
});

/** A frame of the draft as the export draws it. `time` is clip seconds. */
export async function draftFrame(clipId: string, draft: Draft, time: number, width: number, signal?: AbortSignal): Promise<Buffer> {
  const state = draft.editorState;
  const removed = state.pauses?.enabled ? clipRemovals(state.pauses.ranges, draft.start, draft.end) : [];
  const speed = resolveDesign(state.design).speed;
  const [frame] = await renderingService.frames(clipId, [toOutputTime(time, removed) / speed], width, signal, toSpecDraft(draft));
  return frame!.image;
}

/** What the phone draws and plays while the draft runs, worked out by the export's own functions. */
export async function draftScene(clip: OwnedClip, draft: Draft, have: string[] = []) {
  const spec = await renderingService.buildSpec(clip.id, undefined, toSpecDraft(draft));
  const design = resolveDesign(spec.design);
  const aspect = spec.aspectRatio;
  const duration = spec.end - spec.start;
  const removed = spec.pauses?.enabled ? clipRemovals(spec.pauses.ranges ?? [], spec.start, spec.end) : [];
  const srcW = spec.sourceWidth ?? spec.reframe?.sourceWidth ?? 0;
  const srcH = spec.sourceHeight ?? spec.reframe?.sourceHeight ?? 0;
  const layout = resolveLayout(spec.layout, aspect, srcW, srcH);
  const media = spec.media ?? {};
  const scene = buildScene({ design, aspectRatio: aspect, layout, duration, removed, media });
  const storage = getStorage();
  const link = async (key: string) => (await storage.getSignedUrl(key, 6 * 3600)).url;
  const urls = Object.fromEntries(await Promise.all(Object.entries(media).map(async ([id, m]) => [id, await link((m as { key: string }).key)] as const)));
  const known = new Set(have);

  const layers = await Promise.all(
    scene.layers.map(async (s) => {
      const { layer } = s;
      const base = { id: layer.id, a: s.a, b: s.b, over: s.over, opacity: layer.opacity, motion: s.motion };
      if (layer.kind === 'image' || layer.kind === 'video') {
        return {
          ...base, w: s.size!.w, h: s.size!.h, url: urls[layer.mediaId], still: s.media?.kind !== 'video', rotate: layer.rotate, look: matrixOf(layer.look),
          zoom: layer.zoom, zoomTo: layer.zoomTo, focusX: layer.focusX, focusY: layer.focusY, radius: layer.radius, borderColor: layer.borderColor, borderWidth: layer.borderWidth,
          ...(layer.kind === 'video' ? { from: layer.from, speed: layer.speed, volume: layer.volume } : {}),
        };
      }
      const art = layerArt(layer, scene.canvas);
      if (!art) return null;
      const key = createHash('sha1').update(art.svg).digest('hex').slice(0, 16);
      return { ...base, w: art.width, h: art.height, rotate: 0, artKey: key, ...(known.has(key) ? {} : { art: await picture(art.svg) }) };
    }),
  );

  return {
    canvas: scene.canvas,
    duration: round(duration, 3),
    outDuration: scene.duration,
    speed: design.speed,
    removed,
    framing: framingOf(spec, layout, srcW, srcH),
    look: matrixOf(design.look),
    footageLook: matrixOf(design.brollLook),
    footage: scene.broll.map((b) => ({
      id: b.item.id, a: b.a, b: b.b, rect: b.rect, url: urls[b.item.mediaId], still: b.media.kind === 'image', from: b.item.from, speed: b.item.speed, volume: b.item.volume,
      zoom: b.item.zoom, zoomTo: b.item.zoomTo, focusX: b.item.focusX, focusY: b.item.focusY, fade: b.item.fade,
    })),
    layers: layers.filter((l) => l !== null),
    effects: scene.effects.map(({ a, b, effect }) => ({ a, b, type: effect.type, strength: effect.strength, color: effect.color, blur: blurSigma(effect.strength) })),
    shakeZoom: SHAKE_ZOOM,
    captions: spec.captions.length > 0,
    captionStyle: spec.captionStyle,
    /** Text put on by the first editor, clip seconds. */
    overlays: (spec.overlays ?? []).map((o) => ({ ...o, lines: overlayLines(o) })),
    progress: design.progress,
    voice: { volume: design.voice.volume, mutes: scene.mutes },
    sounds: [
      ...scene.sounds.map(({ a, b, sound }) => ({
        a, b, url: sound.sfx ? SFX_FILES[sound.sfx] : urls[sound.mediaId!], from: sound.from, volume: sound.volume, fadeIn: sound.fadeIn, fadeOut: sound.fadeOut, duck: sound.duck, loop: sound.loop,
      })),
      ...sfxInOutput(spec.sfx ?? [], removed).map((e) => ({ a: e.t, b: Math.min(scene.duration, e.t + 2), url: SFX_FILES[e.sound], from: 0, volume: round(dbToGain(e.gainDb), 3), fadeIn: 0, fadeOut: 0, duck: false, loop: false })),
    ],
    music: spec.music
      ? { url: await link(spec.music.key), offsetSec: spec.music.offsetSec, gain: sampled(scene.duration, (t) => musicGain(t, spec.music!, musicSpeechRanges(spec.music!.speech, removed), scene.duration)) }
      : null,
    /** How much the ducked sounds give way, 0-1. */
    duck: scene.sounds.some((s) => s.sound.duck) ? sampled(scene.duration, (t) => duckAmount(t, musicSpeechRanges(spec.speech ?? [], removed))) : [],
  };
}

/** Where the source goes on the canvas: the panel that follows the action, and the one that stays. */
function framingOf(spec: RenderSpec, layout: ReturnType<typeof resolveLayout>, W: number, H: number) {
  const canvas = ASPECT_DIMENSIONS[spec.aspectRatio];
  const whole = cropSizeFor(W || canvas.width, H || canvas.height, spec.aspectRatio);
  const keys: Array<{ t: number; x: number; y: number; w: number; h: number }> = spec.reframe?.keyframes?.length
    ? spec.reframe.keyframes
    : [{ t: 0, x: Math.round(((W || canvas.width) - whole.width) / 2), y: 0, w: whole.width, h: whole.height }];
  const rects = layout.kind === 'react' ? reactPanels(layout, spec.aspectRatio) : null;
  const split = layout.kind === 'split' ? splitPanels(layout, spec.aspectRatio) : null;
  const camTop = layout.kind === 'split' && layout.camPosition === 'top';
  const main = rects?.speaker ?? (split ? { x: 0, y: camTop ? split.camHeight : 0, w: canvas.width, h: split.gameHeight } : { x: 0, y: 0, w: canvas.width, h: canvas.height });
  const still = rects?.broll ?? (split ? { x: 0, y: camTop ? 0 : split.gameHeight, w: canvas.width, h: split.camHeight } : null);
  const cam = layout.kind === 'split' ? layout.cam : { x: 0, y: 0, w: W, h: H };
  const plan = spec.autoZoom?.keyframes ?? [];
  const animated = plan.length > 1 && plan.some((k) => Math.abs(k.z - plan[0]!.z) > 0.005);
  return {
    source: { w: W, h: H },
    main,
    /** Source pixels, clip seconds, eased between by a smoothstep. */
    crop: keys.map((k) => {
      const c = main.h === canvas.height ? k : gameCrop(W, H, { width: canvas.width, gameHeight: main.h }, k.x + k.w / 2, layout.kind === 'split' ? layout.cam : undefined);
      return { t: round(k.t - spec.start, 3), x: c.x, y: c.y, w: c.w, h: c.h };
    }),
    zoom: animated ? plan.map((k) => ({ t: k.t, z: k.z })) : [{ t: 0, z: clamp(spec.zoom ?? 1, 1, 3) }],
    zoomAnchor: ZOOM_ANCHOR_Y,
    still: still && { rect: still, crop: cover(cam, still.w / still.h), blur: layout.kind === 'react' },
    seam: rects ? Math.min(rects.speaker.y + rects.speaker.h, rects.broll.y + rects.broll.h) : null,
  };
}

/** The middle of `box` in the shape of its panel. */
function cover(box: LayoutRect, ratio: number): LayoutRect {
  const wide = box.w / box.h > ratio;
  const w = wide ? box.h * ratio : box.w;
  const h = wide ? box.h : box.w / ratio;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

async function picture(svg: string, width?: number): Promise<string> {
  const sharp = await loadSharp();
  const image = sharp(Buffer.from(svg), { limitInputPixels: 120_000_000 });
  return (await (width ? image.resize({ width, withoutEnlargement: true }) : image).png({ compressionLevel: 6 }).toBuffer()).toString('base64');
}

const options = (words: Record<string, string>, keys: readonly string[] = Object.keys(words)) => keys.map((value) => ({ value, label: words[value] ?? value }));

/** What never changes: the choices the editor offers, with a picture of each text style. */
let choices: Promise<Awaited<ReturnType<typeof makeChoices>>> | null = null;
async function makeChoices() {
  return {
    textStyles: await Promise.all(
      TEXT_PRESETS.map(async (p) => {
        const art = layerArt(textLayerSchema.parse({ id: 'x', kind: 'text', text: 'Olha *isso*', preset: p.key }), { width: 1080, height: 1920 });
        const s = resolveTextStyle(p.key);
        return { key: p.key, name: p.name, color: s.color, highlightColor: s.highlightColor, boxColor: s.box?.color ?? null, size: s.size, art: art ? await picture(art.svg, 420) : null };
      }),
    ),
    looks: [{ value: '', label: 'Original', look: null }, ...Object.entries(LOOKS).map(([value, look]) => ({ value, label: LOOK_WORDS[value] ?? value, look }))],
    effects: options(EFFECT_WORDS, EFFECTS),
    animations: options(MOTION_WORDS, ANIMATIONS),
    shapes: options(SHAPE_WORDS),
    sounds: options(SOUND_WORDS, SFX_NAMES),
    follows: FOLLOW_WORDS,
    camShare: DEFAULT_CAM_SHARE,
    reactShare: DEFAULT_REACT_SHARE,
  };
}

/** Everything the phone's editor opens with, in one answer. */
export async function openDraft(clip: OwnedClip) {
  const video = clip.project.video;
  const [row, cues, style, bounds, zoomOn, media, tracks] = await Promise.all([
    prisma.clip.findUniqueOrThrow({ where: { id: clip.id }, select: clipSelect }),
    captionService.resolveCues(clip.id),
    captionService.resolveStyle(clip.id),
    trimBounds(clip),
    autoZoomEnabled(clip.project.userId),
    listMedia(clip.project.userId),
    prisma.musicTrack.findMany({ where: { userId: clip.project.userId }, orderBy: { createdAt: 'desc' } }),
  ]);
  const dto = toClipDto(row);
  const state = fromJsonOr<EditorState>(clip.editorState, {});
  const aspect = clip.aspectRatio as AspectRatio;
  const { design, overlays } = clipDesign(state, aspect);
  const draft: Draft = {
    title: dto.title,
    description: dto.description,
    hook: dto.hook,
    hashtags: dto.hashtags,
    thumbnailTime: clamp(dto.thumbnailTime, clip.start, clip.end),
    start: clip.start,
    end: clip.end,
    aspectRatio: aspect,
    captions: cues,
    captionOverrides: style,
    reframe: (fromJson<ReframePlan>(clip.reframe) ?? null) as Draft['reframe'],
    editorState: {
      zoom: state.zoom ?? 1,
      overlays,
      audio: resolveAudioSettings(state.audio),
      layout: state.layout ?? FULL_LAYOUT,
      design,
      pauses: state.pauses ?? { enabled: false, minPauseSec: DEFAULT_MIN_PAUSE_SEC, ranges: [] },
      captionsOff: !captionsShown(state, fromJsonOr<{ captions?: boolean }>(clip.project.options, {})),
      autoZoomOff: Boolean(state.autoZoomOff),
      sfxOff: Boolean(state.sfxOff),
    } as Draft['editorState'],
  };
  const { section, vod } = bounds;
  choices ??= makeChoices().catch((err) => { choices = null; throw err; });
  return {
    clip: { id: dto.id, projectId: dto.projectId, projectName: dto.projectName, status: dto.status, thumbnailKey: dto.thumbnailKey, render: dto.render, errorMessage: dto.errorMessage },
    draft,
    source: video && {
      // The source can grow (a stream clip extended): a new length is a new URL.
      url: `/api/projects/${clip.projectId}/source?v=${Math.round(video.durationSec)}`,
      width: video.width, height: video.height, durationSec: video.durationSec, posterKey: video.posterKey,
    },
    bounds: { min: bounds.min, max: bounds.max },
    stream: section && vod ? { offset: section.vodStart - section.start, durationSec: vod.info.durationSec } : null,
    facecam: state.facecam ?? null,
    zoomPlanned: Boolean(state.autoZoom?.keyframes?.length),
    zoomAllowed: Boolean(state.autoZoom?.manual) || zoomOn,
    splittable: ['9:16', '1:1', '16:9'].filter((a) => layoutSupported(a as AspectRatio)),
    score: scoreOf(dto),
    media: await Promise.all(media.map(mediaDto)),
    music: tracks.map((t) => ({ id: t.id, name: t.name, durationSec: t.durationSec })),
    choices: await choices,
  };
}

function scoreOf(clip: ReturnType<typeof toClipDto>) {
  const { score, momentKind } = clip;
  const kind = isMomentKind(momentKind) ? { key: momentKind, ...KIND_WORDS[momentKind] } : null;
  if (!score) return { total: null, reason: clip.reason, kind, highlights: [], factors: [] };
  const weights = score.weights as Record<string, number>;
  const factors = score.factors as Record<string, number | undefined>;
  return {
    total: score.total,
    reason: clip.reason,
    kind,
    highlights: score.highlights.map(highlightWord),
    factors: [
      ...STREAM_SCORE_FACTORS.filter((f) => typeof factors[f] === 'number').map((f) => ({ key: f as string, value: factors[f] ?? 0, weight: 1 })),
      ...SCORE_FACTORS.map((f) => ({ key: f as string, value: factors[f] ?? 0, weight: weights[f] ?? 1 })),
    ]
      .sort((a, b) => b.value * b.weight - a.value * a.weight)
      .map((f) => ({ label: factorWord(f.key), value: round(f.value, 3), weight: round(f.weight, 2) })),
  };
}
