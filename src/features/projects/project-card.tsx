'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Clapperboard, Clock, Film, MoreVertical, Play, Radio, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ProjectStatusBadge } from './status-badge';
import { BorderBeam } from '@/components/magicui/border-beam';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { localFileUrl } from '@/lib/client/media';
import { api } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { MediaImage } from '@/components/common/media-image';
import { cn, formatDuration, formatRelativeTime } from '@/lib/utils';

export interface ProjectCardData {
  id: string;
  name: string;
  status: string;
  errorMessage: string | null;
  clipCount: number;
  createdAt: string;
  updatedAt: string;
  video: {
    durationSec: number;
    posterKey: string | null;
    originalName: string;
    source?: string;
  } | null;
  job: { id: string; status: string; stage: string; progress: number } | null;
}

export function ProjectCard({
  project,
  onDeleted,
}: {
  project: ProjectCardData;
  onDeleted?: (id: string) => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);

  const remove = useAsync(async () => api.delete(`/api/projects/${project.id}`), {
    successMessage: 'Project deleted.',
    onSuccess: () => {
      setConfirmOpen(false);
      onDeleted?.(project.id);
    },
  });

  const isProcessing = project.status === 'PROCESSING';
  const poster = project.video?.posterKey ? localFileUrl(project.video.posterKey) : null;

  return (
    <>
      <article className="group relative overflow-hidden rounded-xl border border-border bg-card card-hover">
        <Link
          href={`/projects/${project.id}`}
          className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Open project ${project.name}`}
        >
          <div className="relative aspect-video overflow-hidden bg-muted">
            <MediaImage
              src={poster}
              loading="lazy"
              className="size-full object-cover transition-[opacity,transform] duration-500 group-hover:scale-[1.03]"
              fallback={
                <div className="grid size-full place-items-center bg-gradient-to-br from-muted to-background">
                  <Film className="size-8 text-muted-foreground/40" />
                </div>
              }
            />

            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-80" />

            {project.video && project.video.durationSec > 0 && (
              <span className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-medium tabular text-white backdrop-blur-sm">
                {formatDuration(project.video.durationSec)}
              </span>
            )}

            <div className="absolute left-2 top-2 flex items-center gap-1.5">
              <ProjectStatusBadge status={project.status} />
              {project.video?.source === 'VOD' && (
                <span className="inline-flex items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                  <Radio className="size-3" />
                  Live VOD
                </span>
              )}
            </div>

            {!isProcessing && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center opacity-0 transition-opacity group-hover:opacity-100">
                <span className="grid size-11 place-items-center rounded-full bg-white/95 shadow-lg">
                  <Play className="size-4 translate-x-px fill-black text-black" />
                </span>
              </div>
            )}
          </div>

          <div className="space-y-2.5 p-4">
            <h3 className="truncate text-sm font-semibold leading-tight" title={project.name}>
              {project.name}
            </h3>

            {isProcessing && project.job ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{formatStage(project.job.stage)}</span>
                  <AnimatedNumber value={Math.round(project.job.progress)} suffix="%" />
                </div>
                <Progress value={project.job.progress} className="h-1" />
              </div>
            ) : project.status === 'FAILED' && project.errorMessage ? (
              <p className="line-clamp-2 text-[11px] leading-relaxed text-destructive">
                {project.errorMessage}
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Clapperboard className="size-3" />
                  {project.clipCount} {project.clipCount === 1 ? 'clip' : 'clips'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="size-3" />
                  {formatRelativeTime(project.updatedAt)}
                </span>
              </div>
            )}
          </div>
        </Link>

        {/* A beam runs round a card while it is being worked on, so it stands
            out in a grid of finished ones. */}
        {isProcessing && <BorderBeam size={90} duration={5} colorFrom="hsl(var(--foreground))" colorTo="hsl(var(--muted-foreground) / 0.4)" />}
        <div className="absolute right-2 top-2 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="secondary"
                size="icon-sm"
                className="bg-black/60 text-white backdrop-blur-sm hover:bg-black/80"
                aria-label={`Actions for ${project.name}`}
              >
                <MoreVertical className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <Link href={`/projects/${project.id}`}>Open project</Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                destructive
                onSelect={(e) => {
                  e.preventDefault();
                  setConfirmOpen(true);
                }}
              >
                <Trash2 />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </article>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Delete "${project.name}"?`}
        description="The source video, every generated clip and all renders will be permanently removed. This cannot be undone."
        confirmLabel="Delete project"
        destructive
        loading={remove.pending}
        onConfirm={() => void remove.run()}
      />
    </>
  );
}

export function formatStage(stage: string): string {
  const map: Record<string, string> = {
    PENDING: 'Queued',
    SCANNING: 'Reading the stream',
    DOWNLOADING: 'Downloading moments',
    UPLOADING: 'Uploading',
    VALIDATING: 'Validating media',
    TRANSCRIBING: 'Transcribing',
    ANALYZING: 'Analysing',
    GENERATING_CLIPS: 'Generating clips',
    REFRAMING: 'Reframing',
    RENDERING: 'Rendering',
    COMPLETED: 'Completed',
    FAILED: 'Failed',
    CANCELLED: 'Cancelled',
  };
  return map[stage] ?? stage;
}
