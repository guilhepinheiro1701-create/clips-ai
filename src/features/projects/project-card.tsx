'use client';

import { inPortuguese } from '@/lib/errors-pt';
import Link from 'next/link';
import { useState } from 'react';
import { MoreHorizontal, Trash2 } from 'lucide-react';
import { Poster, Ring } from '@/components/glass';
import { lit, projectHue } from '@/components/glass/light';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useAsync } from '@/hooks/use-async';
import { api } from '@/lib/client/api';
import { localFileUrl } from '@/lib/client/media';
import { formatDuration, formatRelativeTime } from '@/lib/utils';
import { count, stageWord } from '@/lib/words';
import { ProjectStatus } from './status-badge';

export interface ProjectCardData {
  id: string;
  name: string;
  status: string;
  errorMessage: string | null;
  clipCount: number;
  createdAt: string;
  updatedAt: string;
  video: { durationSec: number; posterKey: string | null; originalName: string; source?: string } | null;
  job: { id: string; status: string; stage: string; progress: number } | null;
}

/** A project's tile, in the project's own light. */
export function ProjectCard({ project, onDeleted }: { project: ProjectCardData; onDeleted?: (id: string) => void }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const remove = useAsync(async () => api.delete(`/api/projects/${project.id}`), {
    successMessage: 'Projeto apagado',
    onSuccess: () => {
      setConfirmOpen(false);
      onDeleted?.(project.id);
    },
  });
  const working = project.status === 'PROCESSING' && project.job;
  const { video } = project;

  return (
    <>
      <article className="relative h-full" style={lit(projectHue(project.id))}>
        <Link href={`/projects/${project.id}`} className="glass-link flex h-full flex-col p-2.5" aria-label={`Abrir ${project.name}`}>
          <Poster src={video?.posterKey ? localFileUrl(video.posterKey) : null} className="aspect-video w-full rounded-xl">
            {video && video.durationSec > 0 && <span className="absolute bottom-2 right-2 rounded-full bg-black/60 px-2.5 py-0.5 text-[12px] font-medium tabular-nums text-white backdrop-blur-md">{formatDuration(video.durationSec)}</span>}
            {video?.source === 'VOD' && <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2.5 py-0.5 text-[12px] font-medium text-white backdrop-blur-md">Live</span>}
          </Poster>
          <div className="flex flex-1 items-center gap-3 px-2.5 pb-2 pt-3">
            <div className="min-w-0 flex-1">
              <h3 className="line-clamp-2 text-[17px] font-medium leading-[23px]" title={project.name}>{project.name}</h3>
              {project.status === 'FAILED' && project.errorMessage ? (
                <p className="mt-1 line-clamp-2 text-[13px] leading-[18px] text-destructive">{inPortuguese(project.errorMessage)}</p>
              ) : working ? (
                <p className="mt-1 text-[13px] text-muted-foreground">{stageWord(project.job!.stage)}</p>
              ) : (
                <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] leading-[18px] text-muted-foreground">
                  {project.status !== 'READY' && <ProjectStatus status={project.status} />}
                  <span>{count(project.clipCount, 'clipe')} · {formatRelativeTime(project.updatedAt)}</span>
                </p>
              )}
            </div>
            {working && <Ring value={project.job!.progress / 100} size={48} width={4}>{Math.round(project.job!.progress)}%</Ring>}
          </div>
        </Link>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="icon-sm" className="absolute right-[18px] top-[18px] bg-black/55 text-white backdrop-blur-md hover:bg-black/75" aria-label={`Ações de ${project.name}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild><Link href={`/projects/${project.id}`}>Abrir projeto</Link></DropdownMenuItem>
            <DropdownMenuItem destructive onSelect={() => setConfirmOpen(true)}><Trash2 /> Apagar</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </article>
      <DeleteProject name={project.name} open={confirmOpen} onOpenChange={setConfirmOpen} loading={remove.pending} onConfirm={() => void remove.run()} />
    </>
  );
}

export function DeleteProject(props: { name: string; open: boolean; onOpenChange: (open: boolean) => void; loading: boolean; onConfirm: () => void }) {
  return (
    <ConfirmDialog
      {...props}
      title={`Apagar “${props.name}”?`}
      description="O vídeo original, os clipes e todos os renders somem de vez. Não dá para desfazer."
      confirmLabel="Apagar projeto"
      destructive
    />
  );
}
