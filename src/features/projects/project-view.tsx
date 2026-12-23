'use client';

/**
 * The project page: a draft waiting to be analysed, a job running, or a set
 * of clips. It moves between them with the real job, in the project's colour.
 */
import { inPortuguese } from '@/lib/errors-pt';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDownWideNarrow, ArrowLeft, BookOpenText, Clapperboard, FileText, ListOrdered, Play, Sparkles, Trash2, Trophy } from 'lucide-react';
import { toast } from 'sonner';
import type { ContentBrief } from '@/ai/brief';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { MediaImage } from '@/components/common/media-image';
import { Chip, Segments, Tag } from '@/components/glass';
import { lit, projectHue, useLight } from '@/components/glass/light';
import { usePageCommands } from '@/components/layout/page-commands';
import { Button } from '@/components/ui/button';
import { ClipCardSkeleton, Skeleton } from '@/components/ui/skeleton';
import { CLIP_GRID } from '@/features/favorites/favorites-view';
import { VodTimeline, type ClipOnStream } from '@/features/vod/vod-timeline';
import { useAsync } from '@/hooks/use-async';
import { useJob } from '@/hooks/use-job';
import { api, describeError } from '@/lib/client/api';
import { localFileUrl } from '@/lib/client/media';
import { clipKinds, orderClips, type ClipSort } from '@/lib/clip-order';
import { cn, formatBytes, formatDuration } from '@/lib/utils';
import { count, kindLabel, whole } from '@/lib/words';
import type { ClipDto } from '@/services/clips';
import { formatStreamTime, streamLinkAt, toVodTime } from '@/vod/clock';
import type { StreamDto } from '@/vod/dto';
import { BriefPanel } from './brief-panel';
import { ClipCard } from './clip-card';
import { MomentGuideDialog } from './moment-guide';
import { MontagePanel } from './montage-panel';
import { PipelineProgress } from './pipeline-progress';
import { DeleteProject } from './project-card';
import { ProjectStatus } from './status-badge';
import { TranscriptPanel } from './transcript-panel';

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
  const [view, setView] = useState<'clips' | 'transcript' | 'brief'>('clips');
  useLight(projectHue(projectId));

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
        toast.error('A análise falhou', { id: `job:${finished.id}`, description: finished.errorMessage ?? undefined });
      }
      if (finished.status === 'COMPLETED' && sawRunning.current) {
        toast.success('Análise pronta', { id: `job:${finished.id}`, description: 'Os clipes estão aqui embaixo, do melhor para o pior.' });
        void import('canvas-confetti').then(({ default: confetti }) =>
          confetti({ particleCount: 140, spread: 80, origin: { y: 0.35 }, colors: ['#ffffff', '#6BE3A4', '#4FDCF2', '#A79BFF'] }),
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
        toast.success('Render pronto', {
          id: `render:${clip.id}`,
          description: `“${clip.title}” já pode ser baixado.`,
          action: { label: 'Abrir', onClick: () => router.push(`/clips/${clip.id}`) },
        });
      } else if (clip.status === 'FAILED') {
        toast.error('O render falhou', { id: `render:${clip.id}`, description: clip.errorMessage ?? `“${clip.title}”` });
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
    { successMessage: 'Análise na fila', onSuccess: () => void load() },
  );

  const removeProject = useAsync(async () => api.delete(`/api/projects/${projectId}`), {
    successMessage: 'Projeto apagado',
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
                  label: hasClips ? 'Analisar de novo' : 'Começar a análise',
                  icon: Sparkles,
                  keywords: ['processar', 'achar clipes'],
                  onSelect: () => void startAnalysis.run(),
                },
              ]
            : []),
          ...(hasClips
            ? [
                { id: 'sort-rank', label: 'Ordenar: melhores primeiro', icon: Trophy, disabled: clipSort === 'rank', onSelect: () => setClipSort('rank') },
                { id: 'sort-score', label: 'Ordenar: por score', icon: ArrowDownWideNarrow, disabled: clipSort === 'score', onSelect: () => setClipSort('score') },
                { id: 'sort-time', label: 'Ordenar: ordem do vídeo', icon: ListOrdered, disabled: clipSort === 'time', onSelect: () => setClipSort('time') },
              ]
            : []),
          { id: 'delete', label: 'Apagar projeto…', icon: Trash2, keywords: ['remover', 'excluir'], onSelect: () => setConfirmDelete(true) },
        ]
      : [],
  );

  if (loading) return <ProjectSkeleton />;

  if (error || !data) {
    return (
      <ErrorState title={error?.title ?? 'Não deu para abrir o projeto'} message={error?.message ?? 'Tente de novo daqui a pouco.'} onRetry={() => void load()} />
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

  const start = (
    <Button variant={clips.length ? 'outline' : 'default'} loading={startAnalysis.pending} onClick={() => void startAnalysis.run()}>
      {!startAnalysis.pending && <Sparkles />} {clips.length ? 'Analisar de novo' : 'Começar a análise'}
    </Button>
  );
  const kinds = clipKinds(clips);
  const kind = kindFilter && kinds.some((k) => k.kind === kindFilter) ? kindFilter : null;
  const facts = video
    ? [
        video.durationSec > 0 ? formatDuration(video.durationSec) : 'Ainda não analisado',
        video.width ? `${video.width} × ${video.height}` : null,
        formatBytes(video.sizeBytes),
        transcript ? `${whole(transcript._count.segments)} trechos, ${count(transcript.speakers.length, 'voz', 'vozes')}` : null,
      ].filter(Boolean)
    : [];

  return (
    <div className="space-y-8" style={lit(projectHue(projectId))}>
      <header className={cn('grid items-center gap-6', video && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-9')}>
        <div className="min-w-0 space-y-4">
          <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground"><Link href="/projects"><ArrowLeft /> Projetos</Link></Button>
          <div className="space-y-2 pl-1.5">
            <h1 className="text-[30px] font-semibold leading-9 tracking-[-0.028em] [overflow-wrap:anywhere]">{project.name}</h1>
            {project.description && <p className="max-w-xl text-base text-muted-foreground">{project.description}</p>}
            {facts.length > 0 && <p className="text-[15px] leading-[21px] text-muted-foreground">{facts.join(' · ')}</p>}
            {video && <p className="truncate text-[13px] text-foreground/50" title={video.originalName}>{video.originalName}</p>}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
              <ProjectStatus status={project.status} />
              {project.demoMode && <Tag tone="warn">Demonstração</Tag>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canStart && start}
            <Button variant="ghost" size="icon" onClick={() => setConfirmDelete(true)} aria-label="Apagar projeto"><Trash2 /></Button>
          </div>
        </div>
        {video && (
          <div className="glass relative overflow-hidden p-2">
            <div className="relative aspect-video overflow-hidden rounded-xl bg-black">
              {video.status === 'READY' ? (
                <video controls preload="metadata" poster={poster ?? undefined} className="size-full" src={`/api/projects/${projectId}/source`}>Este navegador não toca o vídeo.</video>
              ) : (
                <MediaImage src={poster} className="size-full object-cover" fallback={<div className="grid size-full place-items-center"><Play className="size-8 text-white/30" /></div>} />
              )}
            </div>
            {video.errorMessage && <p className="px-3 py-2.5 text-[13px] text-destructive">{inPortuguese(video.errorMessage)}</p>}
          </div>
        )}
      </header>

      {job && (job.status !== 'COMPLETED' || clips.length === 0) && <PipelineProgress job={job} streaming={streaming} onCancel={cancel} onRetry={retry} />}
      {stream && <VodTimeline projectId={projectId} stream={stream} clips={[...onStream.values()]} onChanged={() => void load()} />}

      {clips.length > 0 || transcript ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <Segments
              label="O que mostrar"
              value={view}
              onChange={setView}
              options={[
                { value: 'clips', label: 'Clipes', icon: Clapperboard, count: clips.length },
                ...(transcript ? [{ value: 'transcript' as const, label: 'Transcrição', icon: FileText }] : []),
                ...(brief ? [{ value: 'brief' as const, label: 'O que a IA entendeu', icon: BookOpenText }] : []),
              ]}
            />
            <MomentGuideDialog />
          </div>

          {view === 'transcript' ? (
            <TranscriptPanel projectId={projectId} transcript={transcript} />
          ) : view === 'brief' && brief ? (
            <BriefPanel brief={brief} />
          ) : clips.length === 0 ? (
            <EmptyState icon={Clapperboard} title="Nenhum clipe ainda" description="A análise acha os momentos que valem um clipe." action={canStart && start} />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {clips.length > 1 && (
                  <Segments small label="Ordem" value={clipSort} onChange={setClipSort} options={[{ value: 'rank', label: 'Melhores' }, { value: 'score', label: 'Nota' }, { value: 'time', label: 'Ordem do vídeo' }]} />
                )}
                <MontagePanel projectId={projectId} clips={clips} />
              </div>
              {kinds.length > 1 && (
                <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 py-0.5" role="group" aria-label="Tipo de momento">
                  <Chip on={kind === null} onClick={() => setKindFilter(null)}>Todos</Chip>
                  {kinds.map((k) => (
                    <Chip key={k.kind} on={kind === k.kind} onClick={() => setKindFilter(kind === k.kind ? null : k.kind)}>
                      {kindLabel(k.kind)} <span className="tabular-nums opacity-60">{k.count}</span>
                    </Chip>
                  ))}
                </div>
              )}
              <div className={CLIP_GRID}>
                {orderClips(clips, clipSort, kind).map((clip) => {
                  const at = onStream.get(clip.id);
                  return (
                    <ClipCard
                      key={clip.id}
                      clip={clip}
                      streamAt={stream && at ? { index: at.index, time: formatStreamTime(at.vodStart), href: streamLinkAt(stream.platform, stream.url, at.vodStart) } : undefined}
                      onChanged={() => void load()}
                      onDeleted={(id) => setData((prev) => (prev ? { ...prev, clips: prev.clips.filter((c) => c.id !== id) } : prev))}
                    />
                  );
                })}
              </div>
            </>
          )}
        </section>
      ) : !jobActive ? (
        <EmptyState
          icon={Sparkles}
          title={video ? 'Pronto para analisar' : 'Sem vídeo'}
          description={video ? 'A análise transcreve o vídeo, dá nota a cada momento e cria os clipes.' : 'Este projeto não tem vídeo. Crie outro para enviar um.'}
          action={video ? canStart && start : <Button asChild><Link href="/projects/new">Novo projeto</Link></Button>}
        />
      ) : null}

      <DeleteProject name={project.name} open={confirmDelete} onOpenChange={setConfirmDelete} loading={removeProject.pending} onConfirm={() => void removeProject.run()} />
    </div>
  );
}

function ProjectSkeleton() {
  return (
    <div className="space-y-8">
      <div className="grid gap-9 lg:grid-cols-2">
        <div className="space-y-4 pt-8"><Skeleton className="h-9 w-72" /><Skeleton className="h-5 w-52" /><Skeleton className="h-11 w-48 rounded-full" /></div>
        <Skeleton className="aspect-video w-full rounded-2xl" />
      </div>
      <div className={CLIP_GRID}>{Array.from({ length: 5 }, (_, i) => <ClipCardSkeleton key={i} />)}</div>
    </div>
  );
}
