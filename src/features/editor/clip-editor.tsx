'use client';

/**
 * The clip editor.
 *
 * Layout: settings on the left, preview centre, properties on the right,
 * timeline along the bottom — collapsing to a single column on small screens.
 *
 * Every change runs through `useEditorState`, so undo/redo covers the whole
 * surface. Saving is explicit (with a keyboard shortcut and an unsaved-changes
 * guard) rather than autosaving, because a render must never pick up a half-
 * finished edit.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { captionsShown } from '@/lib/editor-state';
import { ErrorBoundary } from '@/components/common/error-boundary';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Captions,
  Download,
  FileArchive,
  Info,
  Keyboard,
  Loader2,
  RefreshCw,
  Redo2,
  RotateCcw,
  Save,
  Sparkles,
  Type,
  Undo2,
} from 'lucide-react';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { usePageCommands } from '@/components/layout/page-commands';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Hint } from '@/components/ui/tooltip';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ErrorState } from '@/components/common/error-state';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { ScoreRing } from '@/features/projects/score-ring';
import { ClipPreview } from './clip-preview';
import { Timeline } from './timeline';
import { CaptionList } from './caption-list';
import { CaptionStylePanel } from './caption-style-panel';
import { ReframePanel } from './reframe-panel';
import { ScorePanel } from './score-panel';
import { useEditorState, type EditorState } from './use-editor-state';
import { AudioPanel } from './audio-panel';
import { useMusicLibrary } from './use-music-library';
import { speechRanges } from '@/lib/music';
import { planSfx } from '@/lib/sfx';
import { cueWords } from '@/lib/captions/build';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import ButtonCopy from '@/components/smoothui/button-copy';
import { LayoutPanel } from './layout-panel';
import { DesignPanel } from './design-panel';
import { useMediaLibrary } from './use-media-library';
import { EMPTY_DESIGN, shiftDesign, type Design } from '@/lib/design/schema';
import { clipDesign } from '@/lib/design/title';
import { PausePanel } from './pause-panel';
import { DEFAULT_MIN_PAUSE_SEC, clipRemovals, type PauseSettings } from '@/lib/pauses';

import { DEFAULT_CAM_SHARE, FULL_LAYOUT, type LayoutRect } from '@/lib/layout';
import { DEFAULT_AUDIO_SETTINGS, resolveAudioSettings } from '@/lib/audio-settings';
import { useKeyboardShortcuts, SHORTCUTS } from './use-keyboard-shortcuts';
import { useAsync } from '@/hooks/use-async';
import { api, describeError } from '@/lib/client/api';
import { PremiereButton } from '@/components/common/premiere-button';
import { copyText } from '@/lib/client/clipboard';
import { downloadUrl, localFileUrl } from '@/lib/client/media';
import {
  cueIndexAt,
  deleteCue,
  insertCue,
  mergeCues,
  moveCue,
  nextCueIndex,
  normalizeCues,
  previousCueIndex,
  splitCue,
  updateCueText,
} from '@/lib/captions/operations';
import { getPresetConfig, mergeCaptionStyle } from '@/lib/captions/presets';
import { clamp, formatDuration } from '@/lib/utils';
import type { AspectRatio, CaptionStyleConfig, ProcessingOptions, ReframePlan } from '@/types';
import type { ClipDto } from '@/services/clips';
import { formatStreamTime, sectionAt } from '@/vod/clock';
import { StreamReach } from '@/features/vod/stream-reach';
import type { VodSection } from '@/vod/types';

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
      toast.success('Gameplay layout ready', { description: 'The game below now follows the action.' });
    } catch (err) {
      toast.error('The game framing could not be updated', { description: describeError(err).message });
    }
  };

  // --- Saving --------------------------------------------------------------

  const save = useAsync(
    async () => {
      const payload = {
        title: state.title.trim() || 'Untitled clip',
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
      successMessage: 'Changes saved.',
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

  /** Move the clip's edges. Cues are clip-relative, so a moved start shifts them all. */
  const trimTo = useCallback(
    (start: number, end: number) =>
      commit((prev) => {
        const nextDuration = end - start;
        return {
          ...prev,
          start,
          end,
          captions: normalizeCues(
            prev.captions.map((c) => ({
              ...c,
              start: c.start + (prev.start - start),
              end: c.end + (prev.start - start),
            })),
            nextDuration,
          ),
        };
      }, 'trim'),
    [commit],
  );

  const splitAtPlayhead = useCallback(() => {
    const index = selectedCue ?? cueIndexAt(state.captions, currentTime);
    if (index < 0) {
      toast.info('Move the playhead over a caption to split it.');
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
    { successMessage: 'Captions regenerated from the transcript.' },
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
      if (data.degraded) toast.warning('Used the built-in generator', { description: data.degraded });
      return data;
    },
    { successMessage: 'New title and metadata generated.' },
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
        toast.success(created ? 'Render queued' : 'Already rendering', {
          description: created ? 'This page updates when it finishes.' : 'A render for this clip is already running.',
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
    { successMessage: 'Download started.' },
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
              toast.success('Render complete', {
                id: `render:${clipId}`,
                description: 'The clip is ready to export.',
                action: { label: 'Export', onClick: () => void runExport() },
              });
            } else if (data.clip.status === 'FAILED') {
              toast.error('Render failed', { id: `render:${clipId}`, description: data.clip.errorMessage ?? undefined });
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
            ? { id: 'export', label: 'Export MP4', icon: Download, keywords: ['download'], onSelect: () => void exportClip.run() }
            : {
                id: 'render',
                label: isRendering ? 'Rendering…' : 'Render this clip',
                icon: Sparkles,
                disabled: isRendering,
                onSelect: () => void render.run(),
              },
          { id: 'save', label: 'Save changes', icon: Save, shortcut: 'Ctrl+S', disabled: !dirty, onSelect: () => void save.run() },
          { id: 'undo', label: 'Undo', icon: Undo2, shortcut: 'Ctrl+Z', disabled: !canUndo, onSelect: undo },
          { id: 'redo', label: 'Redo', icon: Redo2, shortcut: 'Ctrl+Shift+Z', disabled: !canRedo, onSelect: redo },
          {
            id: 'metadata',
            label: 'Write a new title and description',
            icon: RefreshCw,
            keywords: ['regenerate', 'hashtags', 'hook'],
            onSelect: () => void regenerateMetadata.run(Math.floor(Math.random() * 5) + 1),
          },
          {
            id: 'package',
            label: 'Download Premiere / Resolve package',
            icon: FileArchive,
            keywords: ['zip', 'xml', 'timeline'],
            onSelect: () => window.location.assign(`/api/clips/${clipId}/timeline?format=package`),
          },
          { id: 'shortcuts', label: 'Keyboard shortcuts', icon: Keyboard, onSelect: () => setShowShortcuts(true) },
          {
            id: 'back',
            label: `Back to ${clip.projectName}`,
            icon: ArrowLeft,
            keywords: ['project'],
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
          title={loadError?.title ?? 'Could not load this clip'}
          message={loadError?.message ?? 'Try again in a moment.'}
          onRetry={() => void load()}
        />
      </div>
    );
  }

  const isRendered = clip.status === 'RENDERED' && clip.render?.status === 'COMPLETED';

  return (
    // The toolbar, the preview and the timeline all have to be on screen at
    // once — scrolling the page to reach the timeline is what made this feel
    // like a form rather than an editor. Height is only pinned from xl up,
    // where the three-column layout exists; below that the panels stack and
    // the page scrolls as normal.
    <div className="mx-auto flex max-w-[100rem] flex-col gap-4 xl:h-[calc(100dvh-7rem)] xl:min-h-[44rem]">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap">
            <BreadcrumbItem>
              {/* Through `navigate`, so unsaved changes still prompt before leaving. */}
              <BreadcrumbLink
                href="/projects"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/projects');
                }}
              >
                Projects
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbLink
                href={`/projects/${clip.projectId}`}
                className="truncate"
                onClick={(e) => {
                  e.preventDefault();
                  navigate(`/projects/${clip.projectId}`);
                }}
              >
                {clip.projectName}
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage className="max-w-[32ch] truncate">{state.title || clip.title}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        <div className="flex-1" />

        {dirty && <Badge variant="warning">Unsaved changes</Badge>}

        <div className="flex items-center gap-1">
          <Hint label="Undo (Ctrl+Z)">
            <Button variant="ghost" size="icon" onClick={undo} disabled={!canUndo} aria-label="Undo">
              <Undo2 className="size-4" />
            </Button>
          </Hint>
          <Hint label="Redo (Ctrl+Shift+Z)">
            <Button variant="ghost" size="icon" onClick={redo} disabled={!canRedo} aria-label="Redo">
              <Redo2 className="size-4" />
            </Button>
          </Hint>
          <Hint label="Keyboard shortcuts">
            <Button variant="ghost" size="icon" onClick={() => setShowShortcuts(true)} aria-label="Keyboard shortcuts">
              <Keyboard className="size-4" />
            </Button>
          </Hint>
        </div>

        <Button variant="outline" loading={save.pending} disabled={!dirty} onClick={() => void save.run()}>
          <Save className="size-4" />
          Save
        </Button>

        <PremiereButton clipId={clipId} size="default" onImported={() => void load()} />

        {isRendered ? (
          <Button variant="gradient" loading={exportClip.pending} onClick={() => void exportClip.run()}>
            <Download className="size-4" />
            Export
          </Button>
        ) : (
          <Button
            variant="gradient"
            loading={render.pending}
            disabled={isRendering}
            onClick={() => void render.run()}
          >
            {isRendering ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
            {isRendering ? (
              <>
                Rendering <AnimatedNumber value={Math.round(clip.render?.progress ?? 0)} suffix="%" />
              </>
            ) : (
              'Render'
            )}
          </Button>
        )}
      </div>

      {/* Main grid */}
      <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[19rem_minmax(0,1fr)_20rem]">
        {/* LEFT — settings */}
        <aside className="order-2 space-y-4 xl:order-1 xl:min-h-0 xl:overflow-y-auto xl:pr-1">
          <Card>
            <CardContent className="p-4">
              <ErrorBoundary label="The style panel">
              <Tabs defaultValue="captions">
                <TabsList className="grid w-full grid-cols-4">
                  <TabsTrigger value="layers" className="px-1">
                    Layers
                  </TabsTrigger>
                  <TabsTrigger value="captions" className="px-1">
                    Style
                  </TabsTrigger>
                  <TabsTrigger value="frame" className="px-1">
                    Frame
                  </TabsTrigger>
                  <TabsTrigger value="audio" className="px-1">
                    Audio
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="layers">
                  <DesignPanel
                    design={design}
                    onChange={editDesign}
                    aspectRatio={state.aspectRatio}
                    layout={state.layout}
                    time={currentTime}
                    duration={clipDuration}
                    onSeek={setCurrentTime}
                    library={mediaLibrary}
                  />
                </TabsContent>

                <TabsContent value="captions">
                  <CaptionStylePanel
                    enabled={state.captionsOn}
                    onEnabled={(on) => commit((prev) => ({ ...prev, captionsOn: on }))}
                    style={state.captionStyle}
                    activePreset={projectOptions.captionPreset}
                    onChange={(patch, tag) =>
                      commit(
                        (prev) => ({ ...prev, captionStyle: mergeCaptionStyle(prev.captionStyle, patch) }),
                        tag,
                      )
                    }
                    onPreset={(key) =>
                      commit((prev) => ({ ...prev, captionStyle: getPresetConfig(key) }))
                    }
                  />
                </TabsContent>

                <TabsContent value="frame">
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
                  <div className="mt-4">
                    <LayoutPanel
                      aspectRatio={state.aspectRatio}
                      layout={state.layout}
                      facecam={facecam}
                      source={source}
                      time={state.start + currentTime}
                      onChange={(layout, tag) => commit((prev) => ({ ...prev, layout }), tag)}
                      onCamPicked={(cam) => void applyCam(cam)}
                    />
                  </div>
                </TabsContent>

                <TabsContent value="audio">
                  <AudioPanel
                    audio={state.audio}
                    library={musicLibrary}
                    onChange={(patch, tag) =>
                      commit((prev) => ({ ...prev, audio: { ...prev.audio, ...patch } }), tag)
                    }
                  />
                  <div className="mt-5">
                    <PausePanel
                      clipId={clipId}
                      start={state.start}
                      end={state.end}
                      pauses={state.pauses}
                      onChange={(pauses) => commit((prev) => ({ ...prev, pauses }), 'pauses')}
                    />
                  </div>
                </TabsContent>
              </Tabs>
              </ErrorBoundary>
            </CardContent>
          </Card>
        </aside>

        {/* CENTRE — preview + timeline */}
        <main className="order-1 flex flex-col gap-4 xl:order-2 xl:min-h-0">
          <div className="min-h-0 flex-1">
            {source ? (
              <ErrorBoundary label="The preview">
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
              <ErrorState
                message="The source video for this clip is not available."
                action="It may have been deleted, or the upload never finished."
              />
            )}
          </div>

          <Card className="shrink-0">
            <CardContent className="p-4">
              <ErrorBoundary label="The timeline">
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
                onMoveCue={(index, start, end) =>
                  commit(
                    (prev) => ({ ...prev, captions: moveCue(prev.captions, index, start, end, clipDuration) }),
                    `cue-${index}`,
                  )
                }
                onSplitAtPlayhead={splitAtPlayhead}
              />
              </ErrorBoundary>
              {stream && clip && (
                <div className="mt-2">
                  <StreamReach
                    clipId={clip.id}
                    section={stream.section}
                    vodDurationSec={stream.vodDurationSec}
                    start={state.start}
                    end={state.end}
                    dirty={dirty}
                    save={() => save.run()}
                    onLocalTrim={trimTo}
                    onFetched={() => void load()}
                  />
                </div>
              )}
            </CardContent>
          </Card>
        </main>

        {/* RIGHT — properties */}
        <aside className="order-3 space-y-4 xl:min-h-0 xl:overflow-y-auto xl:pl-1">
          <Card>
            <CardContent className="p-4">
              <ErrorBoundary label="The details panel">
              <Tabs defaultValue="details">
                {/* Labelled, like the Style/Frame tabs opposite. Icons alone
                    gave these tabs no accessible name at all, so a screen
                    reader announced three unnamed tabs. */}
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="details">
                    <Type className="size-4" />
                    Details
                  </TabsTrigger>
                  <TabsTrigger value="cues">
                    <Captions className="size-4" />
                    Captions
                  </TabsTrigger>
                  <TabsTrigger value="score">
                    <Info className="size-4" />
                    Score
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="details" className="space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <Label htmlFor="clip-title">Title</Label>
                        <CopyField text={state.title} label="Title" />
                      </span>
                      <Hint label="Generate a new title, hook and hashtags">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          loading={regenerateMetadata.pending}
                          onClick={() => void regenerateMetadata.run(Math.floor(Math.random() * 5) + 1)}
                          aria-label="Regenerate metadata"
                        >
                          <RefreshCw className="size-3.5" />
                        </Button>
                      </Hint>
                    </div>
                    <Textarea
                      id="clip-title"
                      value={state.title}
                      onChange={(e) => commit((prev) => ({ ...prev, title: e.target.value }), 'title')}
                      rows={2}
                      maxLength={200}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="flex items-center gap-1">
                      <Label htmlFor="clip-hook">Hook</Label>
                      <CopyField text={state.hook} label="Hook" />
                    </span>
                    <Textarea
                      id="clip-hook"
                      value={state.hook}
                      onChange={(e) => commit((prev) => ({ ...prev, hook: e.target.value }), 'hook')}
                      rows={2}
                      maxLength={500}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="flex items-center gap-1">
                      <Label htmlFor="clip-description">Description</Label>
                      <CopyField text={state.description} label="Description" />
                    </span>
                    <Textarea
                      id="clip-description"
                      value={state.description}
                      onChange={(e) => commit((prev) => ({ ...prev, description: e.target.value }), 'description')}
                      rows={4}
                      maxLength={3000}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="flex items-center gap-1">
                      <Label htmlFor="clip-hashtags">Hashtags</Label>
                      <CopyField text={state.hashtags.join(' ')} label="Hashtags" />
                    </span>
                    <Input
                      id="clip-hashtags"
                      value={state.hashtags.join(' ')}
                      onChange={(e) =>
                        commit(
                          (prev) => ({
                            ...prev,
                            hashtags: e.target.value
                              .split(/[\s,]+/)
                              .map((t) => t.trim())
                              .filter(Boolean)
                              .map((t) => (t.startsWith('#') ? t : `#${t}`))
                              .slice(0, 20),
                          }),
                          'hashtags',
                        )
                      }
                      placeholder="#podcast #startup"
                    />
                  </div>

                  <div className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
                    <p className="flex items-center justify-between">
                      <span>Duration</span>
                      <span className="font-medium tabular text-foreground">{formatDuration(clipDuration)}</span>
                    </p>
                    <p className="mt-1.5 flex items-center justify-between">
                      <span>Source range</span>
                      <span className="font-mono tabular text-foreground">
                        {state.start.toFixed(1)}s – {state.end.toFixed(1)}s
                      </span>
                    </p>
                  </div>
                </TabsContent>

                <TabsContent value="cues" className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">{state.captions.length} cues</span>
                    <Hint label="Discard manual edits and rebuild from the transcript">
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={regenerateCaptions.pending}
                        onClick={() => void regenerateCaptions.run()}
                      >
                        <RotateCcw className="size-3.5" />
                        Reset
                      </Button>
                    </Hint>
                  </div>

                  <CaptionList
                    cues={state.captions}
                    currentTime={currentTime}
                    selectedIndex={selectedCue}
                    onSelect={setSelectedCue}
                    onSeek={setCurrentTime}
                    onChangeText={(index, text) =>
                      commit((prev) => ({ ...prev, captions: updateCueText(prev.captions, index, text) }), `text-${index}`)
                    }
                    onDelete={(index) => {
                      commit((prev) => ({ ...prev, captions: deleteCue(prev.captions, index) }));
                      setSelectedCue(null);
                    }}
                    onSplit={(index) =>
                      commit((prev) => {
                        const cue = prev.captions[index];
                        const at = cue ? (cue.start + cue.end) / 2 : currentTime;
                        return { ...prev, captions: splitCue(prev.captions, index, at) };
                      })
                    }
                    onMerge={(index) =>
                      commit((prev) => ({ ...prev, captions: mergeCues(prev.captions, index) }))
                    }
                    onAdd={() =>
                      commit((prev) => ({ ...prev, captions: insertCue(prev.captions, currentTime, clipDuration) }))
                    }
                  />
                </TabsContent>

                <TabsContent value="score">
                  <ScorePanel score={clip.score} reason={clip.reason} kind={clip.momentKind} />
                </TabsContent>
              </Tabs>
              </ErrorBoundary>
            </CardContent>
          </Card>
        </aside>
      </div>

      {/* Shortcuts dialog */}
      <Dialog open={showShortcuts} onOpenChange={setShowShortcuts}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>They work whenever focus is outside a text field.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-2">
            {SHORTCUTS.map((shortcut) => (
              <li key={shortcut.label} className="flex items-center justify-between gap-4 text-sm">
                <span className="text-muted-foreground">{shortcut.label}</span>
                <span className="flex gap-1">
                  {shortcut.keys.map((key) => (
                    <kbd
                      key={key}
                      className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px]"
                    >
                      {key}
                    </kbd>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmLeave !== null}
        onOpenChange={(open) => !open && setConfirmLeave(null)}
        title="Leave without saving?"
        description="This clip has unsaved changes. They will be lost."
        confirmLabel="Discard changes"
        cancelLabel="Stay here"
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

function EditorSkeleton() {
  return (
    // The toolbar, the preview and the timeline all have to be on screen at
    // once — scrolling the page to reach the timeline is what made this feel
    // like a form rather than an editor. Height is only pinned from xl up,
    // where the three-column layout exists; below that the panels stack and
    // the page scrolls as normal.
    <div className="mx-auto flex max-w-[100rem] flex-col gap-4 xl:h-[calc(100dvh-7rem)] xl:min-h-[44rem]">
      <div className="flex items-center justify-between">
        <Skeleton className="h-8 w-36" />
        <Skeleton className="h-10 w-48" />
      </div>
      <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[19rem_minmax(0,1fr)_20rem]">
        <Skeleton className="order-2 h-[32rem] rounded-xl xl:order-1" />
        <div className="order-1 space-y-4 xl:order-2">
          <Skeleton className="mx-auto h-[26rem] w-full max-w-sm rounded-xl" />
          <Skeleton className="h-32 rounded-xl" />
        </div>
        <Skeleton className="order-3 h-[32rem] rounded-xl" />
      </div>
    </div>
  );
}

/**
 * Copy a field to the clipboard, for pasting into the platform when posting.
 * SmoothUI's button shows a spinner for a second before confirming; copying
 * is instant, so that wait is switched off rather than faked.
 */
function CopyField({ text, label }: { text: string; label: string }) {
  return (
    <span
      title={`Copy ${label}`}
      className="[&_button]:min-h-0 [&_button]:min-w-0 [&_button]:border-0 [&_button]:bg-transparent [&_button]:p-1.5 [&_button]:text-muted-foreground hover:[&_button]:text-foreground [&_svg]:size-3.5"
    >
      <ButtonCopy
        loadingDuration={0}
        duration={1500}
        disabled={!text.trim()}
        onCopy={async () => {
          await copyText(text);
          toast.success(`${label} copied`);
        }}
      />
    </span>
  );
}
