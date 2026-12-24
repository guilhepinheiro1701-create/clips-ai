'use client';

/**
 * The clip editor: the clip on its stage, the timeline under it, and one
 * inspector beside them with everything that can be changed. On a narrow
 * screen the three stack.
 *
 * Every change runs through `useEditorState`, so undo covers the whole
 * surface. Saving is explicit (with a shortcut and a guard on leaving) rather
 * than automatic, because a render must never pick up a half-finished edit.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Tabs from '@radix-ui/react-tabs';
import {
  AudioLines, ChevronLeft, Check, Copy, Crop, Download, FileArchive, Gauge, Keyboard, Layers, MessageSquareText, Redo2, RefreshCw, RotateCcw, Save, Sparkles, Subtitles, Text, Undo2,
} from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { ErrorBoundary } from '@/components/common/error-boundary';
import { ErrorState } from '@/components/common/error-state';
import { PremiereButton } from '@/components/common/premiere-button';
import { Panel, Ring, Status } from '@/components/glass';
import { usePageCommands } from '@/components/layout/page-commands';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { Skeleton } from '@/components/ui/skeleton';
import { Hint } from '@/components/ui/tooltip';
import { StreamReach } from '@/features/vod/stream-reach';
import { useAsync } from '@/hooks/use-async';
import { DEFAULT_AUDIO_SETTINGS, resolveAudioSettings } from '@/lib/audio-settings';
import { cueWords } from '@/lib/captions/build';
import { cueIndexAt, deleteCue, insertCue, mergeCues, moveCue, nextCueIndex, normalizeCues, previousCueIndex, shiftCues, splitCue, updateCueText } from '@/lib/captions/operations';
import { getPresetConfig, mergeCaptionStyle } from '@/lib/captions/presets';
import { api, describeError } from '@/lib/client/api';
import { copyText } from '@/lib/client/clipboard';
import { downloadUrl, localFileUrl } from '@/lib/client/media';
import { EMPTY_DESIGN, shiftDesign, type Design } from '@/lib/design/schema';
import { clipDesign } from '@/lib/design/title';
import { captionsShown } from '@/lib/editor-state';
import { DEFAULT_CAM_SHARE, FULL_LAYOUT, type LayoutRect } from '@/lib/layout';
import { speechRanges } from '@/lib/music';
import { DEFAULT_MIN_PAUSE_SEC, clipRemovals, type PauseSettings } from '@/lib/pauses';
import { planSfx } from '@/lib/sfx';
import { clamp, cn, formatDuration } from '@/lib/utils';
import type { ClipDto } from '@/services/clips';
import type { AspectRatio, CaptionStyleConfig, ProcessingOptions, ReframePlan } from '@/types';
import { formatStreamTime, sectionAt } from '@/vod/clock';
import type { VodSection } from '@/vod/types';
import { AudioPanel } from './audio-panel';
import { CaptionList } from './caption-list';
import { CaptionStylePanel } from './caption-style-panel';
import { ClipPreview } from './clip-preview';
import { DesignPanel } from './design-panel';
import { LayoutPanel } from './layout-panel';
import { PausePanel } from './pause-panel';
import { ReframePanel } from './reframe-panel';
import { ScorePanel } from './score-panel';
import { Timeline } from './timeline';
import { useEditorState } from './use-editor-state';
import { useKeyboardShortcuts, SHORTCUTS } from './use-keyboard-shortcuts';
import { useMediaLibrary } from './use-media-library';
import { useMusicLibrary } from './use-music-library';

const TOOLS = [
  { key: 'details', label: 'Texto', icon: Text },
  { key: 'cues', label: 'Falas', icon: MessageSquareText },
  { key: 'captions', label: 'Legenda', icon: Subtitles },
  { key: 'frame', label: 'Quadro', icon: Crop },
  { key: 'layers', label: 'Camadas', icon: Layers },
  { key: 'audio', label: 'Som', icon: AudioLines },
  { key: 'score', label: 'Nota', icon: Gauge },
] as const;

/** Pause removal off: the state a clip starts in. */
const NO_PAUSES: PauseSettings = { enabled: false, minPauseSec: DEFAULT_MIN_PAUSE_SEC, ranges: [] };

interface ClipResponse {
  clip: ClipDto;
}

interface CaptionsResponse {
  cues: ClipDto['captions'];
  style: CaptionStyleConfig;
}

export function ClipEditor({ clipId }: { clipId: string }) {
  const router = useRouter();

  const [clip, setClip] = useState<ClipDto | null>(null);
  const [projectOptions, setProjectOptions] = useState<Partial<ProcessingOptions>>({});
  // Found by the pipeline, not edited here: the split layout's cam region.
  const [facecam, setFacecam] = useState<LayoutRect | null>(null);
  const [trimBounds, setTrimBounds] = useState<{ min: number; max: number } | null>(null);
  const [stream, setStream] = useState<{ section: VodSection; vodDurationSec: number } | null>(null);
  const [source, setSource] = useState<{ url: string; poster?: string; width: number; height: number; duration: number } | null>(null);
  const [loading, setLoading] = useState(true);
  // Settings can switch auto-zoom off for every clip; the render then skips
  // it, so the preview does too.
  const [autoZoomAllowed, setAutoZoomAllowed] = useState(true);
  useEffect(() => {
    api
      .get<{ settings: { autoZoom?: boolean } }>('/api/settings')
      .then((r) => setAutoZoomAllowed(r.settings.autoZoom !== false))
      .catch(() => {});
  }, []);
  const [loadError, setLoadError] = useState<{ title: string; message: string } | null>(null);

  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selectedCue, setSelectedCue] = useState<number | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [tool, setTool] = useState<string>('details');
  const [confirmLeave, setConfirmLeave] = useState<string | null>(null);

  const editor = useEditorState({
    start: 0,
    end: 0,
    title: '',
    description: '',
    hook: '',
    hashtags: [],
    aspectRatio: '9:16',
    zoom: 1,
    captions: [],
    captionStyle: getPresetConfig('viral'),
    reframe: null,
    overlays: [],
    thumbnailTime: 0,
    audio: DEFAULT_AUDIO_SETTINGS,
    layout: FULL_LAYOUT,
    design: EMPTY_DESIGN,
    designOrigin: 0,
    pauses: NO_PAUSES,
    captionsOn: true,
    autoZoomOn: true,
    sfxOn: true,
    autoZoom: null,
  });

  const { state, commit, reset, undo, redo, canUndo, canRedo, dirty, markSaved } = editor;

  // Music: the library for the picker, and what the preview plays — the same
  // speech ranges the render ducks under (src/services/rendering.ts).
  const musicLibrary = useMusicLibrary();
  const musicTrack = state.audio.music ? musicLibrary.tracks.find((t) => t.id === state.audio.music!.trackId) : undefined;
  const musicSpeech = useMemo(() => speechRanges(state.captions.flatMap((c) => cueWords(c))), [state.captions]);
  // A sound of the media library can be the music too (an AI sets it so).
  const mediaLibrary = useMediaLibrary();
  const mediaTrack = state.audio.music ? mediaLibrary.items.find((m) => m.id === state.audio.music!.trackId && m.url) : undefined;
  const musicUrl = musicTrack?.url ?? mediaTrack?.url ?? null;
  const musicLength = musicTrack?.durationSec ?? mediaTrack?.durationSec ?? 0;
  const previewMusic = useMemo(
    () =>
      state.audio.music && musicUrl
        ? {
            url: musicUrl,
            trackDurationSec: musicLength,
            volume: state.audio.music.volume,
            duck: state.audio.music.duck,
            duckLevel: state.audio.music.duckLevel,
            offsetSec: state.audio.music.offsetSec,
            speech: musicSpeech,
          }
        : null,
    [state.audio.music, musicUrl, musicLength, musicSpeech],
  );

  // The design over the clip's present edges. Dragging an edge in and out
  // again loses nothing: the stored one is only moved when it is edited.
  const design = useMemo(
    () => (Math.abs(state.start - state.designOrigin) < 0.0005 ? state.design : shiftDesign(state.design, state.start - state.designOrigin, state.end - state.start)),
    [state.design, state.designOrigin, state.start, state.end],
  );
  const editDesign = useCallback(
    (update: (design: Design) => Design, tag?: string) =>
      commit((prev) => {
        const shift = prev.start - prev.designOrigin;
        const now = Math.abs(shift) < 0.0005 ? prev.design : shiftDesign(prev.design, shift, prev.end - prev.start);
        const next = update(now);
        return next === now ? prev : { ...prev, design: next, designOrigin: prev.start };
      }, tag && `design-${tag}`),
    [commit],
  );

  // Sound effects: the same plan the render mixes (src/services/rendering.ts).
  const previewSfx = useMemo(
    () =>
      state.sfxOn
        ? planSfx({
            zoomKeyframes: state.autoZoomOn && autoZoomAllowed ? state.autoZoom?.keyframes : null,
            cues: state.captionsOn ? state.captions : [],
            duration: state.end - state.start,
          })
        : null,
    [state.sfxOn, state.autoZoomOn, autoZoomAllowed, state.autoZoom, state.captionsOn, state.captions, state.start, state.end],
  );

  // --- Loading -------------------------------------------------------------

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setLoadError(null);
      const [{ clip: loaded }, captionData] = await Promise.all([
        api.get<ClipResponse>(`/api/clips/${clipId}`),
        api.get<CaptionsResponse>(`/api/clips/${clipId}/captions`),
      ]);

      setClip(loaded);

      const project = await api.get<{
        project: {
          options: Partial<ProcessingOptions>;
          video: { width: number; height: number; durationSec: number; posterKey: string | null } | null;
        };
        stream: { sections: VodSection[]; durationSec: number } | null;
      }>(`/api/projects/${loaded.projectId}`);

      // A stream clip is trimmed within the part of the broadcast downloaded
      // around it, and the timeline shows just that part, in stream time.
      const section = project.stream?.sections.length ? sectionAt(project.stream.sections, loaded.start) : null;
      setTrimBounds(section ? { min: section.start, max: section.end } : null);
      setStream(section && project.stream ? { section, vodDurationSec: project.stream.durationSec } : null);

      setProjectOptions(project.project.options ?? {});
      const video = project.project.video;
      setSource(
        video
          ? {
              // The source can grow (a stream clip extended past what was
              // downloaded); a new length is a new URL, so the player reloads.
              url: `/api/projects/${loaded.projectId}/source?v=${Math.round(video.durationSec)}`,
              poster: video.posterKey ? localFileUrl(video.posterKey) : undefined,
              width: video.width,
              height: video.height,
              duration: video.durationSec,
            }
          : null,
      );

      // An old yellow headline becomes today's title, as the render shows it.
      const drawn = clipDesign(loaded.editorState, loaded.aspectRatio as AspectRatio);
      reset({
        start: loaded.start,
        end: loaded.end,
        title: loaded.title,
        description: loaded.description,
        hook: loaded.hook,
        hashtags: loaded.hashtags,
        aspectRatio: loaded.aspectRatio as AspectRatio,
        zoom: loaded.editorState.zoom ?? 1,
        captions: captionData.cues,
        captionStyle: captionData.style,
        reframe: loaded.reframe,
        overlays: drawn.overlays,
        design: drawn.design,
        designOrigin: loaded.start,
        thumbnailTime: loaded.thumbnailTime,
        audio: resolveAudioSettings(loaded.editorState.audio),
        layout: loaded.editorState.layout ?? FULL_LAYOUT,
        pauses: loaded.editorState.pauses ?? NO_PAUSES,
        captionsOn: captionsShown(loaded.editorState, project.project.options),
        autoZoomOn: !loaded.editorState.autoZoomOff,
        sfxOn: !loaded.editorState.sfxOff,
        autoZoom: loaded.editorState.autoZoom?.keyframes?.length ? { keyframes: loaded.editorState.autoZoom.keyframes } : null,
      });
      spoken.current = null;
      setFacecam(loaded.editorState.facecam ?? null);
      setCurrentTime(0);
    } catch (err) {
      setLoadError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [clipId, reset]);

  useEffect(() => {
    void load();
  }, [load]);

  // The App Router carries the previous page's scroll offset across a client
  // navigation. Arriving here from a clip card half-way down a project page
  // would drop the user into the middle of the editor, with the save and
  // render controls off-screen. A full-screen tool always opens at its header.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [clipId]);

  // --- Gameplay layout -----------------------------------------------------

  /**
   * A webcam area marked by hand: stack it over the game, then re-plan the
   * game crop around it so it follows the action instead of the cam.
   */
  const applyCam = async (cam: LayoutRect) => {
    setFacecam(cam);
    commit((prev) => ({
      ...prev,
      layout: {
        kind: 'split',
        cam,
        camShare: prev.layout.kind === 'split' ? prev.layout.camShare : DEFAULT_CAM_SHARE,
        camPosition: prev.layout.kind === 'split' ? prev.layout.camPosition : 'top',
      },
    }));
    try {
      const data = await api.post<{ clip: { reframe: ReframePlan | null } }>(
        `/api/clips/${clipId}/reframe`,
        { mode: 'auto', aspectRatio: state.aspectRatio, facecam: cam },
        { timeoutMs: 5 * 60_000 },
      );
      commit((prev) => ({ ...prev, reframe: data.clip.reframe }));
      toast.success('Webcam no lugar', { description: 'O jogo agora segue a ação.' });
    } catch (err) {
      toast.error('O enquadramento do jogo não mudou', { description: describeError(err).message });
    }
  };

  // --- Saving --------------------------------------------------------------

  const save = useAsync(
    async () => {
      const payload = {
        title: state.title.trim() || 'Clipe sem título',
        description: state.description,
        hook: state.hook,
        hashtags: state.hashtags,
        start: state.start,
        end: state.end,
        aspectRatio: state.aspectRatio,
        thumbnailTime: clamp(state.thumbnailTime, state.start, state.end),
        captions: state.captions,
        captionOverrides: state.captionStyle,
        reframe: state.reframe,
        editorState: {
          zoom: state.zoom,
          overlays: state.overlays,
          audio: state.audio,
          layout: state.layout,
          design,
          pauses: state.pauses,
          captionsOff: !state.captionsOn,
          autoZoomOff: !state.autoZoomOn,
          sfxOff: !state.sfxOn,
        },
      };
      const result = await api.patch<ClipResponse>(`/api/clips/${clipId}`, payload);
      setClip(result.clip);
      return result;
    },
    {
      successMessage: 'Salvo',
      onSuccess: () => markSaved(),
    },
  );

  // Warn on tab close with unsaved work.
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const navigate = useCallback(
    (href: string) => {
      if (dirty) setConfirmLeave(href);
      else router.push(href);
    },
    [dirty, router],
  );

  // --- Caption operations --------------------------------------------------

  const clipDuration = Math.max(0.01, state.end - state.start);

  /** Source seconds whose cues are in the state: a trim outwards goes past them. */
  const spoken = useRef<{ start: number; end: number } | null>(null);

  /** Move the clip's edges. Cues are clip-relative, so a moved start shifts them all, words included. */
  const trimTo = useCallback(
    (start: number, end: number) =>
      commit((prev) => {
        const had = spoken.current ?? { start: prev.start, end: prev.end };
        spoken.current = { start: Math.max(had.start, start), end: Math.min(had.end, end) };
        return { ...prev, start, end, captions: shiftCues(prev.captions, prev.start - start, end - start) };
      }, 'trim'),
    [commit],
  );

  // Seconds a trim gave back come without words: ask for them once the handle rests.
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    const had = spoken.current;
    const { start, end } = state;
    if (!had || (had.start <= start + 0.2 && had.end >= end - 0.2)) return;
    const timer = setTimeout(async () => {
      try {
        const { cues } = await api.put<{ cues: ClipDto['captions'] }>(`/api/clips/${clipId}/editor`, {
          start, end, style: latest.current.captionStyle, gaps: [{ start, end: Math.max(start, had.start) }, { start: Math.min(end, had.end), end }],
        });
        // Moved again meanwhile: the next rest asks for its own.
        if (latest.current.start !== start || latest.current.end !== end) return;
        spoken.current = { start, end };
        // An undo can have brought some of them back already.
        const missing = (now: ClipDto['captions']) => cues.filter((c) => !now.some((p) => p.start < c.end - 0.05 && p.end > c.start + 0.05));
        if (missing(latest.current.captions).length) commit((prev) => ({ ...prev, captions: normalizeCues([...prev.captions, ...missing(prev.captions)], end - start) }), 'trim');
      } catch {
        // The clip only misses those lines; "Refazer" brings them.
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [state, clipId, commit]);

  const splitAtPlayhead = useCallback(() => {
    const index = selectedCue ?? cueIndexAt(state.captions, currentTime);
    if (index < 0) {
      toast.info('Leve a agulha até uma fala para dividir.');
      return;
    }
    commit((prev) => ({ ...prev, captions: splitCue(prev.captions, index, currentTime) }));
  }, [selectedCue, state.captions, currentTime, commit]);

  const deleteSelected = useCallback(() => {
    const index = selectedCue ?? cueIndexAt(state.captions, currentTime);
    if (index < 0) return;
    commit((prev) => ({ ...prev, captions: deleteCue(prev.captions, index) }));
    setSelectedCue(null);
  }, [selectedCue, state.captions, currentTime, commit]);

  const regenerateCaptions = useAsync(
    async () => {
      const data = await api.delete<{ cues: ClipDto['captions'] }>(`/api/clips/${clipId}/captions`);
      commit((prev) => ({ ...prev, captions: data.cues }));
      return data;
    },
    { successMessage: 'Legendas refeitas a partir da fala' },
  );

  const regenerateMetadata = useAsync(
    async (variation: number) => {
      const data = await api.post<{ clip: ClipDto; degraded: string | null; provider: string }>(
        `/api/clips/${clipId}/metadata`,
        { variation },
      );
      commit((prev) => ({
        ...prev,
        title: data.clip.title,
        description: data.clip.description,
        hook: data.clip.hook,
        hashtags: data.clip.hashtags,
      }));
      if (data.degraded) toast.warning('Escrito pelo gerador simples', { description: data.degraded });
      return data;
    },
    { successMessage: 'Texto novo pronto' },
  );

  // --- Render / export -----------------------------------------------------

  const render = useAsync(
    async () => {
      if (dirty) await save.run();
      return api.post<{ renderJobId: string; created: boolean }>(`/api/clips/${clipId}/render`, {
        aspectRatio: state.aspectRatio,
      });
    },
    {
      onSuccess: (result) => {
        const { created } = result as { created: boolean };
        toast.success(created ? 'Na fila para renderizar' : 'Já está renderizando', {
          description: created ? 'A tela avisa quando ficar pronto.' : undefined,
        });
        void load();
      },
    },
  );

  const exportClip = useAsync(
    async () => {
      const result = await api.post<{ export: { id: string } }>('/api/exports', { clipId });
      const download = await api.post<{ url: string; filename: string }>(
        `/api/exports/${result.export.id}/download`,
      );
      downloadUrl(download.url, download.filename);
      return download;
    },
    { successMessage: 'Baixando o vídeo' },
  );

  // Poll while a render is in flight, and say so when it lands.
  const isRendering = clip?.status === 'RENDERING';
  const runExport = exportClip.run;
  useEffect(() => {
    if (!isRendering) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void api
          .get<ClipResponse>(`/api/clips/${clipId}`)
          .then((data) => {
            if (data.clip.status === 'RENDERED') {
              toast.success('Vídeo pronto', {
                id: `render:${clipId}`,
                description: data.clip.title,
                action: { label: 'Baixar', onClick: () => void runExport() },
              });
            } else if (data.clip.status === 'FAILED') {
              toast.error('O vídeo falhou', { id: `render:${clipId}`, description: data.clip.errorMessage ?? undefined });
            }
            setClip(data.clip);
          })
          .catch(() => {});
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [isRendering, clipId, runExport]);

  // --- Shortcuts -----------------------------------------------------------

  useKeyboardShortcuts(
    {
      onPlayPause: () => setPlaying((p) => !p),
      onPrevious: () => {
        const index = previousCueIndex(state.captions, currentTime);
        const cue = state.captions[index];
        if (cue) setCurrentTime(cue.start);
      },
      onNext: () => {
        const index = nextCueIndex(state.captions, currentTime);
        const cue = state.captions[index];
        if (cue) setCurrentTime(cue.start);
      },
      onSplit: splitAtPlayhead,
      onDelete: deleteSelected,
      onUndo: undo,
      onRedo: redo,
      onSave: () => void save.run(),
    },
    !loading && !loadError,
  );

  // --- Render --------------------------------------------------------------

  // ⌘K: the editor's main actions, for keyboard-first editing.
  const clipRendered = clip?.status === 'RENDERED' && clip.render?.status === 'COMPLETED';
  usePageCommands(
    clip
      ? [
          clipRendered
            ? { id: 'export', label: 'Baixar o vídeo', icon: Download, keywords: ['mp4', 'exportar'], onSelect: () => void exportClip.run() }
            : {
                id: 'render',
                label: isRendering ? 'Renderizando…' : 'Renderizar este clipe',
                icon: Sparkles,
                disabled: isRendering,
                onSelect: () => void render.run(),
              },
          { id: 'save', label: 'Salvar', icon: Save, shortcut: 'Ctrl+S', disabled: !dirty, onSelect: () => void save.run() },
          { id: 'undo', label: 'Desfazer', icon: Undo2, shortcut: 'Ctrl+Z', disabled: !canUndo, onSelect: undo },
          { id: 'redo', label: 'Refazer', icon: Redo2, shortcut: 'Ctrl+Shift+Z', disabled: !canRedo, onSelect: redo },
          {
            id: 'metadata',
            label: 'Escrever outro título e descrição',
            icon: RefreshCw,
            keywords: ['gerar', 'hashtags', 'gancho'],
            onSelect: () => void regenerateMetadata.run(Math.floor(Math.random() * 5) + 1),
          },
          {
            id: 'package',
            label: 'Baixar o projeto para Premiere ou Resolve',
            icon: FileArchive,
            keywords: ['zip', 'xml', 'timeline'],
            onSelect: () => window.location.assign(`/api/clips/${clipId}/timeline?format=package`),
          },
          { id: 'shortcuts', label: 'Atalhos do teclado', icon: Keyboard, onSelect: () => setShowShortcuts(true) },
          {
            id: 'back',
            label: `Voltar para ${clip.projectName}`,
            icon: ChevronLeft,
            keywords: ['projeto'],
            onSelect: () => navigate(`/projects/${clip.projectId}`),
          },
        ]
      : [],
  );

  if (loading) return <EditorSkeleton />;

  if (loadError || !clip) {
    return (
      <div className="mx-auto max-w-5xl">
        <ErrorState
          title={loadError?.title ?? 'Este clipe não abriu'}
          message={loadError?.message ?? 'Tente de novo daqui a pouco.'}
          onRetry={() => void load()}
        />
      </div>
    );
  }

  const progress = Math.round(clip.render?.progress ?? 0);
  const setText = (field: 'title' | 'hook' | 'description') => (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value;
    commit((prev) => ({ ...prev, [field]: value }), field);
  };

  return (
    // The stage and the timeline have to be on screen at once, so from xl up
    // the height is the window's and only the inspector scrolls.
    <div className={ROOM}>
      <header className="flex flex-wrap items-center gap-x-2 gap-y-3">
        <Button variant="secondary" size="icon" onClick={() => navigate(`/projects/${clip.projectId}`)} aria-label={`Voltar para ${clip.projectName}`}><ChevronLeft /></Button>
        <div className="ml-1.5 min-w-0 flex-1 basis-40">
          <h1 className="truncate text-[17px] font-semibold leading-[23px]">{state.title || clip.title}</h1>
          <p className="truncate text-[13px] leading-[18px] text-muted-foreground">{clip.projectName}</p>
        </div>
        {dirty && <Status tone="warn" className="mr-2 hidden sm:inline-flex">Não salvo</Status>}
        <div className="flex items-center">
          <Hint label="Desfazer (Ctrl+Z)"><Button variant="ghost" size="icon" onClick={undo} disabled={!canUndo} aria-label="Desfazer"><Undo2 /></Button></Hint>
          <Hint label="Refazer (Ctrl+Shift+Z)"><Button variant="ghost" size="icon" onClick={redo} disabled={!canRedo} aria-label="Refazer"><Redo2 /></Button></Hint>
          <Hint label="Atalhos do teclado"><Button variant="ghost" size="icon" className="hidden md:inline-flex" onClick={() => setShowShortcuts(true)} aria-label="Atalhos do teclado"><Keyboard /></Button></Hint>
        </div>
        <div className="flex w-full gap-2 sm:w-auto [&>*]:flex-1">
        <Button variant="secondary" loading={save.pending} disabled={!dirty} onClick={() => void save.run()}>Salvar</Button>
        {clipRendered ? (
          <Button loading={exportClip.pending} onClick={() => void exportClip.run()}>{!exportClip.pending && <Download />} Baixar</Button>
        ) : isRendering ? (
          <Button disabled className="tabular-nums disabled:opacity-100"><Ring value={progress / 100} size={18} width={2.5} /> {progress}%</Button>
        ) : (
          <Button loading={render.pending} onClick={() => void render.run()}>{!render.pending && <Sparkles />} Renderizar</Button>
        )}
        </div>
      </header>

      <div className={COLUMNS}>
        <div className="no-scrollbar flex min-w-0 flex-col gap-4 xl:min-h-0 xl:overflow-y-auto">
          <div className="flex min-h-0 flex-1 flex-col justify-center py-1">
            {source ? (
              <ErrorBoundary label="A prévia">
                <ClipPreview
                  src={source.url}
                  poster={source.poster}
                  start={state.start}
                  end={state.end}
                  aspectRatio={state.aspectRatio}
                  reframe={state.reframe}
                  captions={state.captionsOn ? state.captions : []}
                  captionStyle={state.captionStyle}
                  overlays={state.overlays}
                  zoom={state.zoom}
                  autoZoom={state.autoZoomOn && autoZoomAllowed ? state.autoZoom : null}
                  sourceWidth={source.width}
                  sourceHeight={source.height}
                  layout={state.layout}
                  skipRanges={state.pauses.enabled ? clipRemovals(state.pauses.ranges, state.start, state.end) : undefined}
                  music={previewMusic}
                  sfx={previewSfx}
                  design={design}
                  media={mediaLibrary.media}
                  speech={musicSpeech}
                  currentTime={currentTime}
                  onTimeChange={setCurrentTime}
                  playing={playing}
                  onPlayingChange={setPlaying}
                />
              </ErrorBoundary>
            ) : (
              <ErrorState message="O vídeo deste clipe não está mais aqui." action="Ele pode ter sido apagado, ou o envio não terminou." />
            )}
          </div>

          <section aria-label="Linha do tempo" className="glass shrink-0 space-y-3 px-4 py-3">
            <ErrorBoundary label="A linha do tempo">
              <Timeline
                sourceDuration={source?.duration ?? state.end}
                bounds={trimBounds}
                view={stream ? { start: stream.section.start, end: stream.section.end, offset: stream.section.vodStart } : null}
                formatLabel={formatStreamTime}
                start={state.start}
                end={state.end}
                currentTime={currentTime}
                captions={state.captions}
                removedRanges={state.pauses.enabled ? state.pauses.ranges : undefined}
                selectedCueIndex={selectedCue}
                onTrim={trimTo}
                onSeek={setCurrentTime}
                onSelectCue={setSelectedCue}
                onMoveCue={(index, start, end) => commit((prev) => ({ ...prev, captions: moveCue(prev.captions, index, start, end, clipDuration) }), `cue-${index}`)}
                onSplitAtPlayhead={splitAtPlayhead}
              />
            </ErrorBoundary>
            {stream && (
              <StreamReach
                clipId={clip.id} section={stream.section} vodDurationSec={stream.vodDurationSec} start={state.start} end={state.end}
                dirty={dirty} save={() => save.run()} onLocalTrim={trimTo} onFetched={() => void load()}
              />
            )}
          </section>
        </div>

        <Tabs.Root value={tool} onValueChange={setTool} className="flex min-w-0 flex-col gap-4 xl:min-h-0">
          <Tabs.List aria-label="Ferramentas" className="glass grid shrink-0 grid-cols-7 gap-0.5 p-1.5">
            {TOOLS.map((t) => (
              <Tabs.Trigger key={t.key} value={t.key} className={cn('relative flex h-[54px] min-w-0 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium leading-[14px] transition-colors', tool === t.key ? 'text-tint' : 'text-foreground/55 hover:text-foreground')}>
                {tool === t.key && <motion.span layoutId="tool" className="absolute inset-0 rounded-xl bg-primary/15" transition={{ type: 'spring', bounce: 0.12, duration: 0.4 }} aria-hidden />}
                <t.icon className="relative size-[19px]" aria-hidden />
                <span className="relative">{t.label}</span>
              </Tabs.Trigger>
            ))}
          </Tabs.List>

          <div className="no-scrollbar min-w-0 xl:min-h-0 xl:flex-1 xl:overflow-y-auto xl:rounded-2xl xl:pb-6">
            <ErrorBoundary key={tool} label="Este painel">
              <Tabs.Content value="details" className={PANE}>
                <Panel
                  title="Texto da postagem" className="space-y-5"
                  trailing={<Button variant="ghost" size="sm" loading={regenerateMetadata.pending} onClick={() => void regenerateMetadata.run(Math.floor(Math.random() * 5) + 1)}>{!regenerateMetadata.pending && <RefreshCw />} Escrever outro</Button>}
                >
                  <Field id="clip-title" label="Título" text={state.title}><Textarea id="clip-title" value={state.title} onChange={setText('title')} rows={2} maxLength={200} /></Field>
                  <Field id="clip-hook" label="Gancho" text={state.hook}><Textarea id="clip-hook" value={state.hook} onChange={setText('hook')} rows={2} maxLength={500} /></Field>
                  <Field id="clip-description" label="Descrição" text={state.description}><Textarea id="clip-description" value={state.description} onChange={setText('description')} rows={4} maxLength={3000} /></Field>
                  <Field id="clip-hashtags" label="Hashtags" text={state.hashtags.join(' ')}>
                    <Hashtags value={state.hashtags} onChange={(hashtags) => commit((prev) => ({ ...prev, hashtags }), 'hashtags')} />
                  </Field>
                </Panel>
                <Panel title="Clipe" className="space-y-3 text-[15px] leading-[21px]">
                  <p className="flex justify-between gap-3"><span className="text-muted-foreground">Duração</span><span className="tabular-nums">{formatDuration(clipDuration)}</span></p>
                  <p className="flex justify-between gap-3"><span className="text-muted-foreground">No vídeo original</span><span className="tabular-nums">{formatDuration(state.start)} – {formatDuration(state.end)}</span></p>
                </Panel>
                <Panel title="Editar em outro programa" className="space-y-3">
                  <p className="text-[13px] leading-[18px] text-muted-foreground">Baixe em camadas para o Premiere. Depois traga a edição de volta pelo botão de enviar.</p>
                  <PremiereButton clipId={clipId} size="default" onImported={() => void load()} />
                </Panel>
              </Tabs.Content>

              <Tabs.Content value="cues" className={PANE}>
                <div className="flex min-h-9 items-center justify-between gap-3 px-1">
                  <h2 className="section-title">{state.captions.length === 1 ? '1 fala' : `${state.captions.length} falas`}</h2>
                  <Hint label="Joga fora suas mudanças e refaz a partir da fala"><Button variant="ghost" size="sm" loading={regenerateCaptions.pending} onClick={() => void regenerateCaptions.run()}>{!regenerateCaptions.pending && <RotateCcw />} Refazer</Button></Hint>
                </div>
                <CaptionList
                  cues={state.captions}
                  currentTime={currentTime}
                  selectedIndex={selectedCue}
                  onSelect={setSelectedCue}
                  onSeek={setCurrentTime}
                  onChangeText={(index, text) => commit((prev) => ({ ...prev, captions: updateCueText(prev.captions, index, text) }), `text-${index}`)}
                  onDelete={(index) => {
                    commit((prev) => ({ ...prev, captions: deleteCue(prev.captions, index) }));
                    setSelectedCue(null);
                  }}
                  onSplit={(index) =>
                    commit((prev) => {
                      const cue = prev.captions[index];
                      return { ...prev, captions: splitCue(prev.captions, index, cue ? (cue.start + cue.end) / 2 : currentTime) };
                    })
                  }
                  onMerge={(index) => commit((prev) => ({ ...prev, captions: mergeCues(prev.captions, index) }))}
                  onAdd={() => commit((prev) => ({ ...prev, captions: insertCue(prev.captions, currentTime, clipDuration) }))}
                />
              </Tabs.Content>

              <Tabs.Content value="captions" className={PANE}>
                <CaptionStylePanel
                  enabled={state.captionsOn}
                  onEnabled={(on) => commit((prev) => ({ ...prev, captionsOn: on }))}
                  style={state.captionStyle}
                  activePreset={projectOptions.captionPreset}
                  onChange={(patch, tag) => commit((prev) => ({ ...prev, captionStyle: mergeCaptionStyle(prev.captionStyle, patch) }), tag)}
                  onPreset={(key) => commit((prev) => ({ ...prev, captionStyle: getPresetConfig(key) }))}
                />
              </Tabs.Content>

              <Tabs.Content value="frame" className={PANE}>
                <LayoutPanel
                  aspectRatio={state.aspectRatio}
                  layout={state.layout}
                  facecam={facecam}
                  source={source}
                  time={state.start + currentTime}
                  onChange={(layout, tag) => commit((prev) => ({ ...prev, layout }), tag)}
                  onCamPicked={(cam) => void applyCam(cam)}
                />
                <ReframePanel
                  clipId={clipId}
                  aspectRatio={state.aspectRatio}
                  zoom={state.zoom}
                  autoZoomPlanned={Boolean(state.autoZoom) && autoZoomAllowed}
                  autoZoomOn={state.autoZoomOn}
                  onAutoZoom={(on) => commit((prev) => ({ ...prev, autoZoomOn: on }))}
                  sfxOn={state.sfxOn}
                  onSfx={(on) => commit((prev) => ({ ...prev, sfxOn: on }))}
                  reframe={state.reframe}
                  sourceWidth={source?.width ?? 0}
                  sourceHeight={source?.height ?? 0}
                  currentTime={state.start + currentTime}
                  onAspectRatio={(ratio) => commit((prev) => ({ ...prev, aspectRatio: ratio }))}
                  onZoom={(zoom) => commit((prev) => ({ ...prev, zoom }), 'zoom')}
                  onReframe={(plan) => commit((prev) => ({ ...prev, reframe: plan }))}
                  facecam={state.layout.kind === 'split' ? state.layout.cam : null}
                />
              </Tabs.Content>

              <Tabs.Content value="layers" className={PANE}>
                <DesignPanel design={design} onChange={editDesign} aspectRatio={state.aspectRatio} layout={state.layout} time={currentTime} duration={clipDuration} onSeek={setCurrentTime} library={mediaLibrary} />
              </Tabs.Content>

              <Tabs.Content value="audio" className={PANE}>
                <AudioPanel audio={state.audio} library={musicLibrary} onChange={(patch, tag) => commit((prev) => ({ ...prev, audio: { ...prev.audio, ...patch } }), tag)} />
                <PausePanel clipId={clipId} start={state.start} end={state.end} pauses={state.pauses} onChange={(pauses) => commit((prev) => ({ ...prev, pauses }), 'pauses')} />
              </Tabs.Content>

              <Tabs.Content value="score" className={PANE}>
                <ScorePanel score={clip.score} reason={clip.reason} kind={clip.momentKind} />
              </Tabs.Content>
            </ErrorBoundary>
          </div>
        </Tabs.Root>
      </div>

      <Dialog open={showShortcuts} onOpenChange={setShowShortcuts}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Atalhos do teclado</DialogTitle>
            <DialogDescription>Funcionam fora dos campos de texto.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1">
            {SHORTCUTS.map((s) => (
              <li key={s.label} className="flex min-h-10 items-center justify-between gap-4 text-[15px]">
                <span>{s.label}</span>
                <span className="flex gap-1">{s.keys.map((key) => <Kbd key={key}>{key}</Kbd>)}</span>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmLeave !== null}
        onOpenChange={(open) => !open && setConfirmLeave(null)}
        title="Sair sem salvar?"
        description="As mudanças deste clipe serão perdidas."
        confirmLabel="Sair sem salvar"
        cancelLabel="Continuar editando"
        destructive
        onConfirm={() => {
          const href = confirmLeave;
          setConfirmLeave(null);
          if (href) router.push(href);
        }}
      />
    </div>
  );
}

const ROOM = 'flex flex-col gap-5 [--stage-height:min(52dvh,30rem)] xl:-mb-8 xl:h-[calc(100dvh-4rem)] xl:min-h-[42rem] xl:[--stage-height:max(18rem,calc(100dvh-27rem))]';
const COLUMNS = 'grid min-h-0 flex-1 gap-6 xl:grid-cols-[minmax(0,1fr)_400px] xl:gap-8';
const PANE = 'space-y-6 focus-visible:outline-none';

function EditorSkeleton() {
  return (
    <div className={ROOM} aria-hidden>
      <div className="flex items-center gap-3"><Skeleton className="size-11 rounded-full" /><Skeleton className="h-6 w-48" /><Skeleton className="ml-auto h-11 w-36 rounded-full" /></div>
      <div className={COLUMNS}>
        <div className="flex flex-col gap-4">
          <div className="grid flex-1 place-items-center"><Skeleton className="aspect-[9/16] h-[var(--stage-height)] rounded-2xl" /></div>
          <Skeleton className="h-44 rounded-2xl" />
        </div>
        <div className="space-y-4"><Skeleton className="h-[66px] rounded-2xl" /><Skeleton className="h-96 rounded-2xl" /></div>
      </div>
    </div>
  );
}

/** One text of the post, with a way to copy it for pasting where it is posted by hand. */
function Field({ id, label, text, children }: { id: string; label: string; text: string; children: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-[15px] font-medium leading-[21px]">{label}</label>
        <Button variant="ghost" size="icon-sm" disabled={!text.trim()} aria-label={`Copiar ${label.toLowerCase()}`} onClick={() => void copyText(text).then(() => setCopied(true), () => toast.error('Não deu para copiar'))}>{copied ? <Check className="text-success" /> : <Copy />}</Button>
      </div>
      {children}
    </div>
  );
}

const asTags = (text: string) => text.split(/[\s,]+/).filter(Boolean).map((t) => (t.startsWith('#') ? t : `#${t}`)).slice(0, 20);

/** Hashtags as they are typed: a space being typed is not swallowed. */
function Hashtags({ value, onChange }: { value: string[]; onChange: (tags: string[]) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input
      id="clip-hashtags" value={draft ?? value.join(' ')} placeholder="#futebol #cortes"
      onChange={(e) => { setDraft(e.target.value); onChange(asTags(e.target.value)); }} onBlur={() => setDraft(null)}
    />
  );
}
