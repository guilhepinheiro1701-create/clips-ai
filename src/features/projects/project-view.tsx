'use client';

/**
 * The project page.
 *
 * Three states in one place: a draft waiting to be analysed, a job running, and
 * a finished set of clips. The transition between them is driven by real job
 * state, and the clip grid refreshes itself while anything is rendering.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowDownWideNarrow,
  Clapperboard,
  Clock,
  ListOrdered,
  Trophy,
  Download,
  FileText,
  Play,
  Sparkles,
  BookOpenText,
  Trash2,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ClipCardSkeleton, Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/components/common/page-header';
import { MediaImage } from '@/components/common/media-image';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { ProjectStatusBadge } from './status-badge';
import { PipelineProgress } from './pipeline-progress';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { BlurFade } from '@/components/magicui/blur-fade';
import { ClipCard } from './clip-card';
import { MontagePanel } from './montage-panel';
import { clipKinds, orderClips, type ClipSort } from '@/lib/clip-order';
import { PLAYBOOK, isMomentKind } from '@/ai/moment-kinds';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { TranscriptPanel } from './transcript-panel';
import { VodTimeline, type ClipOnStream } from '@/features/vod/vod-timeline';
import { BriefPanel } from './brief-panel';
import { MomentGuideDialog } from './moment-guide';
import type { ContentBrief } from '@/ai/brief';
import { formatStreamTime, streamLinkAt, toVodTime } from '@/vod/clock';
import type { StreamDto } from '@/vod/dto';
import { toast } from 'sonner';
import { usePageCommands } from '@/components/layout/page-commands';
import { useJob } from '@/hooks/use-job';
import { useAsync } from '@/hooks/use-async';
import { api, describeError } from '@/lib/client/api';
import { localFileUrl } from '@/lib/client/media';
import { formatBytes, formatDuration } from '@/lib/utils';
import type { ClipDto } from '@/services/clips';

interface ProjectResponse {
  project: {
    id: string;
    name: string;
    description: string | null;
    status: string;
    errorMessage: string | null;
    demoMode: boolean;
    clipCount: number;
    createdAt: string;
    video: {
      id: string;
      status: string;
      durationSec: number;
      width: number;
      height: number;
      originalName: string;
      posterKey: string | null;
      sizeBytes: number;
      errorMessage: string | null;
    } | null;
    job: { id: string; status: string; stage: string; progress: number } | null;
  };
  clips: ClipDto[];
  transcript: {
    id: string;
    language: string;
    provider: string;
    confidence: number;
    speakers: Array<{ key: string; label: string; color: string; totalSpeakingSec: number }>;
    _count: { segments: number };
  } | null;
  /** Set when the project was cut from a Twitch or Kick VOD. */
  stream: StreamDto | null;
  brief: ContentBrief | null;
}

export function ProjectView({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [data, setData] = useState<ProjectResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [clipSort, setClipSort] = useState<ClipSort>('rank');
  const [kindFilter, setKindFilter] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await api.get<ProjectResponse>(`/api/projects/${projectId}`));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Same reason as the editor: arriving from a scrolled projects list must not
  // land the user part-way down this page.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [projectId]);

  const jobId = data?.project.job?.id ?? null;
  // Celebrate a finished analysis only if it finished while this page was
  // watching: the hook also reports completion for a job that was already
  // done when the page opened, and for failures.
  const sawRunning = useRef(false);
  const { job, streaming, cancel, retry } = useJob(jobId, {
    // A finished job means new clips exist — reload rather than guess.
    onComplete: (finished) => {
      void load();
      if (finished.status === 'FAILED' && sawRunning.current) {
        toast.error('Analysis failed', { id: `job:${finished.id}`, description: finished.errorMessage ?? undefined });
      }
      if (finished.status === 'COMPLETED' && sawRunning.current) {
        toast.success('Analysis complete', { id: `job:${finished.id}`, description: 'The clips are ready below, best first.' });
        void import('canvas-confetti').then(({ default: confetti }) =>
          confetti({ particleCount: 140, spread: 80, origin: { y: 0.35 }, colors: ['#ffffff', '#d4d4d4', '#737373', '#262626'] }),
        );
      }
    },
  });
  useEffect(() => {
    if (job && (job.status === 'RUNNING' || job.status === 'PENDING')) sawRunning.current = true;
  }, [job]);

  // A render that finishes while the page is open says so, with a way to it.
  const clipStatus = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!data) return;
    const before = clipStatus.current;
    clipStatus.current = new Map(data.clips.map((c) => [c.id, c.status]));
    if (!before) return;
    for (const clip of data.clips) {
      if (before.get(clip.id) !== 'RENDERING' || clip.status === 'RENDERING') continue;
      if (clip.status === 'RENDERED') {
        toast.success('Render complete', {
          id: `render:${clip.id}`,
          description: `"${clip.title}" is ready to export.`,
          action: { label: 'Open', onClick: () => router.push(`/clips/${clip.id}`) },
        });
      } else if (clip.status === 'FAILED') {
        toast.error('Render failed', { id: `render:${clip.id}`, description: clip.errorMessage ?? `"${clip.title}"` });
      }
    }
  }, [data, router]);

  // Refresh while any clip is rendering so its progress bar is real.
  const hasRendering = useMemo(
    () => (data?.clips ?? []).some((c) => c.status === 'RENDERING'),
    [data?.clips],
  );
  useEffect(() => {
    if (!hasRendering) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 2500);
    return () => clearInterval(timer);
  }, [hasRendering, load]);

  const startAnalysis = useAsync(
    async () => api.post(`/api/projects/${projectId}/process`),
    { successMessage: 'Analysis queued.', onSuccess: () => void load() },
  );

  const removeProject = useAsync(async () => api.delete(`/api/projects/${projectId}`), {
    successMessage: 'Project deleted.',
    onSuccess: () => {
      setConfirmDelete(false);
      router.push('/projects');
    },
  });

  // ⌘K: this project's actions.
  const anyJobActive = ['RUNNING', 'PENDING'].includes(job?.status ?? data?.project.job?.status ?? '');
  const commandsCanStart = !!data?.project.video && data.project.video.status !== 'UPLOADING' && !anyJobActive;
  const hasClips = (data?.clips.length ?? 0) > 0;
  usePageCommands(
    data
      ? [
          ...(commandsCanStart
            ? [
                {
                  id: 'analyse',
                  label: hasClips ? 'Re-run analysis' : 'Start analysis',
                  icon: Sparkles,
                  keywords: ['process', 'find clips'],
                  onSelect: () => void startAnalysis.run(),
                },
              ]
            : []),
          ...(hasClips
            ? [
                { id: 'sort-rank', label: 'Sort clips: best first', icon: Trophy, disabled: clipSort === 'rank', onSelect: () => setClipSort('rank') },
                { id: 'sort-score', label: 'Sort clips: by score', icon: ArrowDownWideNarrow, disabled: clipSort === 'score', onSelect: () => setClipSort('score') },
                { id: 'sort-time', label: 'Sort clips: in video order', icon: ListOrdered, disabled: clipSort === 'time', onSelect: () => setClipSort('time') },
              ]
            : []),
          { id: 'delete', label: 'Delete project…', icon: Trash2, keywords: ['remove'], onSelect: () => setConfirmDelete(true) },
        ]
      : [],
  );

  if (loading) return <ProjectSkeleton />;

  if (error || !data) {
    return (
      <div className="mx-auto max-w-7xl">
        <ErrorState
          title={error?.title ?? 'Could not load project'}
          message={error?.message ?? 'Try again in a moment.'}
          onRetry={() => void load()}
        />
      </div>
    );
  }

  const { project, clips, transcript, stream, brief } = data;
  // Where each clip sits in the broadcast, numbered in grid order.
  const onStream: Map<string, ClipOnStream> = new Map();
  if (stream?.sections.length) {
    clips.forEach((c, i) => {
      const vodStart = toVodTime(stream.sections, c.start);
      const vodEnd = toVodTime(stream.sections, c.end);
      if (vodStart !== null) onStream.set(c.id, { id: c.id, index: i + 1, title: c.title, vodStart, vodEnd: vodEnd ?? vodStart + (c.end - c.start) });
    });
  }
  const video = project.video;
  const poster = video?.posterKey ? localFileUrl(video.posterKey) : null;
  // Until the job hook has fetched, fall back to the job status that came with
  // the project. Without it, a project that had just been queued rendered as
  // "Ready to analyse" and offered to start a second analysis.
  const jobStatus = job?.status ?? project.job?.status ?? null;
  const jobActive = jobStatus === 'RUNNING' || jobStatus === 'PENDING';
  const canStart = video && video.status !== 'UPLOADING' && !jobActive;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink asChild>
              <Link href="/projects">Projects</Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage className="max-w-[40ch] truncate">{project.name}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {project.name}
            <ProjectStatusBadge status={project.status} />
            {project.demoMode && <Badge variant="warning">Demo run</Badge>}
          </span>
        }
        description={project.description ?? undefined}
        actions={
          <>
            {canStart && (
              <Button
                variant={clips.length ? 'outline' : 'gradient'}
                loading={startAnalysis.pending}
                onClick={() => void startAnalysis.run()}
              >
                <Sparkles className="size-4" />
                {clips.length ? 'Re-run analysis' : 'Start analysis'}
              </Button>
            )}
            <Button variant="ghost" size="icon" onClick={() => setConfirmDelete(true)} aria-label="Delete project">
              <Trash2 className="size-4" />
            </Button>
          </>
        }
      />

      {/* Source video */}
      {video && (
        <Card>
          <CardContent className="p-0">
            <div className="grid gap-0 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div className="relative aspect-video overflow-hidden rounded-t-xl bg-black md:rounded-l-xl md:rounded-tr-none">
                {video.status === 'READY' ? (
                  <video
                    controls
                    preload="metadata"
                    poster={poster ?? undefined}
                    className="size-full"
                    src={`/api/projects/${projectId}/source`}
                  >
                    Your browser cannot play this video.
                  </video>
                ) : (
                  <MediaImage
                    src={poster}
                    className="size-full object-cover"
                    fallback={
                      <div className="grid size-full place-items-center">
                        <Play className="size-8 text-white/30" />
                      </div>
                    }
                  />
                )}
              </div>

              <dl className="grid grid-cols-2 gap-4 p-5 md:grid-cols-1">
                <Meta icon={FileText} label="File" value={video.originalName} truncate />
                <Meta
                  icon={Clock}
                  label="Duration"
                  value={video.durationSec > 0 ? formatDuration(video.durationSec) : 'Not analysed yet'}
                />
                <Meta
                  icon={Clapperboard}
                  label="Resolution"
                  value={video.width ? `${video.width} × ${video.height}` : '—'}
                />
                <Meta icon={Download} label="Size" value={formatBytes(video.sizeBytes)} />
                {transcript && (
                  <Meta
                    icon={Users}
                    label="Transcript"
                    value={`${transcript._count.segments} segments · ${transcript.speakers.length} speakers · ${transcript.provider}`}
                  />
                )}
              </dl>
            </div>

            {video.errorMessage && (
              <p className="border-t border-destructive/25 bg-destructive/10 px-5 py-3 text-sm text-destructive">
                {video.errorMessage}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {stream && (
        <VodTimeline projectId={projectId} stream={stream} clips={[...onStream.values()]} onChanged={() => void load()} />
      )}

      {/* Job */}
      {job && (job.status !== 'COMPLETED' || clips.length === 0) && (
        <PipelineProgress job={job} streaming={streaming} onCancel={cancel} onRetry={retry} />
      )}

      {/* Clips + transcript */}
      {clips.length > 0 || transcript ? (
        <Tabs defaultValue="clips">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList>
              <TabsTrigger value="clips">
                <Clapperboard className="size-4" />
                Clips ({clips.length})
              </TabsTrigger>
              <TabsTrigger value="transcript" disabled={!transcript}>
                <FileText className="size-4" />
                Transcript
              </TabsTrigger>
              {brief && (
                <TabsTrigger value="brief">
                  <BookOpenText className="size-4" />
                  AI brief
                </TabsTrigger>
              )}
            </TabsList>
            <MomentGuideDialog />
          </div>

          {brief && (
            <TabsContent value="brief">
              <BriefPanel brief={brief} />
            </TabsContent>
          )}

          <TabsContent value="clips">
            {clips.length === 0 ? (
              <EmptyState
                icon={Clapperboard}
                title="No clips yet"
                description="Run the analysis to find the moments worth clipping."
                action={
                  canStart && (
                    <Button variant="gradient" loading={startAnalysis.pending} onClick={() => void startAnalysis.run()}>
                      <Sparkles className="size-4" />
                      Start analysis
                    </Button>
                  )
                }
              />
            ) : (
              <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ClipToolbar
                  clips={clips}
                  sort={clipSort}
                  onSort={setClipSort}
                  kind={kindFilter}
                  onKind={setKindFilter}
                />
                <MontagePanel projectId={projectId} clips={clips} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {orderClips(clips, clipSort, kindFilter && clips.some((c) => (c.momentKind ?? 'other') === kindFilter) ? kindFilter : null).map((clip, i) => (
                  <BlurFade key={clip.id} delay={Math.min(i, 8) * 0.05}>
                    <ClipCard
                      clip={clip}
                      streamAt={
                        stream && onStream.has(clip.id)
                          ? {
                              index: onStream.get(clip.id)!.index,
                              time: formatStreamTime(onStream.get(clip.id)!.vodStart),
                              href: streamLinkAt(stream.platform, stream.url, onStream.get(clip.id)!.vodStart),
                            }
                          : undefined
                      }
                      onChanged={() => void load()}
                      onDeleted={(id) =>
                        setData((prev) =>
                          prev ? { ...prev, clips: prev.clips.filter((c) => c.id !== id) } : prev,
                        )
                      }
                    />
                  </BlurFade>
                ))}
              </div>
              </div>
            )}
          </TabsContent>

          <TabsContent value="transcript">
            <TranscriptPanel projectId={projectId} transcript={transcript} />
          </TabsContent>
        </Tabs>
      ) : !jobActive ? (
        <EmptyState
          icon={Sparkles}
          title={video ? 'Ready to analyse' : 'No video attached'}
          description={
            video
              ? 'Start the analysis to transcribe the video, score every moment and generate clips.'
              : 'This project has no source video. Create a new project to upload one.'
          }
          action={
            video ? (
              <Button variant="gradient" loading={startAnalysis.pending} onClick={() => void startAnalysis.run()}>
                <Sparkles className="size-4" />
                Start analysis
              </Button>
            ) : (
              <Button asChild variant="gradient">
                <Link href="/projects/new">New project</Link>
              </Button>
            )
          }
        />
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete "${project.name}"?`}
        description="The source video, every clip and all renders are permanently removed. This cannot be undone."
        confirmLabel="Delete project"
        destructive
        loading={removeProject.pending}
        onConfirm={() => void removeProject.run()}
      />
    </div>
  );
}

function Meta({
  icon: Icon,
  label,
  value,
  truncate,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  truncate?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
      </dt>
      <dd className={`mt-1 text-sm font-medium ${truncate ? 'truncate' : ''}`} title={truncate ? value : undefined}>
        {value}
      </dd>
    </div>
  );
}

function ProjectSkeleton() {
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <Skeleton className="h-8 w-32" />
      <Skeleton className="h-9 w-72" />
      <Skeleton className="h-64 w-full rounded-xl" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <ClipCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}

/**
 * Sort and narrow the clip grid: the pipeline's ranking, the score, or the
 * order in the video; and one moment kind at a time.
 */
function ClipToolbar({
  clips,
  sort,
  onSort,
  kind,
  onKind,
}: {
  clips: ClipDto[];
  sort: ClipSort;
  onSort: (sort: ClipSort) => void;
  kind: string | null;
  onKind: (kind: string | null) => void;
}) {
  const kinds = clipKinds(clips);
  if (clips.length < 2) return null;
  const label = (k: string) => (isMomentKind(k) ? PLAYBOOK[k].label : 'Other');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={sort}
        onValueChange={(v) => v && onSort(v as ClipSort)}
        aria-label="Sort clips"
      >
        <ToggleGroupItem value="rank" className="px-3 text-xs">
          Best first
        </ToggleGroupItem>
        <ToggleGroupItem value="score" className="px-3 text-xs">
          Score
        </ToggleGroupItem>
        <ToggleGroupItem value="time" className="px-3 text-xs">
          In video order
        </ToggleGroupItem>
      </ToggleGroup>
      {kinds.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show one kind of moment">
          <Button
            type="button"
            size="sm"
            variant={kind === null ? 'secondary' : 'ghost'}
            className="h-7 px-2.5 text-xs"
            onClick={() => onKind(null)}
          >
            All ({clips.length})
          </Button>
          {kinds.map((k) => (
            <Button
              key={k.kind}
              type="button"
              size="sm"
              variant={kind === k.kind ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-xs"
              onClick={() => onKind(kind === k.kind ? null : k.kind)}
            >
              {label(k.kind)} ({k.count})
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
