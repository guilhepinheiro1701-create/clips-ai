'use client';

/**
 * Capas: every clip's cover, and a scrubber to choose a better frame. The
 * frame is taken through the clip's own framing, so it matches the video.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Camera, ChevronLeft, ChevronRight, ImageIcon } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Chip, Panel, Poster } from '@/components/glass';
import { Choice, Slide } from '@/components/glass/controls';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { ScoreRing } from '@/features/projects/score-ring';
import { useAsync } from '@/hooks/use-async';
import { api, describeError } from '@/lib/client/api';
import { localFileUrl } from '@/lib/client/media';
import { clamp, cn, formatDuration, formatTimecode } from '@/lib/utils';
import { count } from '@/lib/words';
import type { ClipDto } from '@/services/clips';

type ClipRow = ClipDto & { project: { id: string; name: string } };
interface ClipsPage { items: ClipRow[]; pagination: { page: number; totalPages: number; total: number; hasMore: boolean } }

const GRID = 'grid grid-cols-2 items-start gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6';

export function ThumbnailsView() {
  const [data, setData] = useState<ClipsPage | null>(null);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [project, setProject] = useState('all');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [editing, setEditing] = useState<ClipRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError(null);
      setData(await api.get<ClipsPage>(`/api/clips?${new URLSearchParams({ page: String(page), pageSize: '24', sort: 'recent', ...(project !== 'all' && { projectId: project }) })}`));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [page, project]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    api.get<{ items: Array<{ id: string; name: string }> }>('/api/projects?pageSize=100').then((r) => setProjects(r.items), () => undefined);
  }, []);

  if (error) return <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />;
  const at = data?.pagination;
  return (
    <div className="space-y-7">
      <PageHeader
        title="Capas" description="Escolha o melhor quadro de cada clipe."
        actions={projects.length > 0 && <div className="w-full sm:w-64"><Choice label="Projeto" value={project} onChange={(v) => { setProject(v); setPage(1); }} options={[{ value: 'all', label: 'Todos os projetos' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} /></div>}
      />
      {!data ? <div className={GRID}>{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-[9/16] rounded-2xl" />)}</div> : data.items.length === 0 ? (
        <Panel><EmptyState icon={ImageIcon} title="Nenhum clipe ainda" description="As capas aparecem quando um projeto gera clipes." action={<Button asChild><Link href="/projects/new">Criar um projeto</Link></Button>} /></Panel>
      ) : (
        <>
          <div className={cn(GRID, 'transition-opacity', loading && 'opacity-50')}>
            {data.items.map((c) => (
              <button key={c.id} type="button" onClick={() => setEditing(c)} aria-label={`Trocar a capa de ${c.title}`} className="press group min-w-0 text-left">
                <Poster src={c.thumbnailKey ? localFileUrl(c.thumbnailKey) : null} className="aspect-[9/16] w-full rounded-2xl">
                  <span className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/70 to-transparent" aria-hidden />
                  {c.score && <ScoreRing score={c.score.total} size={34} strokeWidth={3} showLabel={false} className="absolute right-2.5 top-2.5" />}
                  <span className="absolute bottom-3 left-3.5 text-[13px] font-medium tabular-nums text-white">{formatDuration(c.durationSec)}</span>
                  <span className="absolute bottom-2.5 right-2.5 grid size-9 place-items-center rounded-full bg-black/45 text-white backdrop-blur transition-colors group-hover:bg-primary group-hover:text-primary-foreground" aria-hidden><Camera className="size-4" /></span>
                </Poster>
                <span className="mt-2.5 line-clamp-2 px-1 text-[15px] font-medium leading-[21px]">{c.title}</span>
                <span className="block truncate px-1 text-[13px] leading-[18px] text-muted-foreground">{c.project.name}</span>
              </button>
            ))}
          </div>
          {at && at.totalPages > 1 && (
            <div className="flex items-center justify-center gap-4">
              <Button size="icon" variant="secondary" aria-label="Página anterior" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}><ChevronLeft /></Button>
              <p className="text-[13px] tabular-nums text-muted-foreground">{at.page} de {at.totalPages} · {count(at.total, 'clipe')}</p>
              <Button size="icon" variant="secondary" aria-label="Próxima página" disabled={!at.hasMore || loading} onClick={() => setPage((p) => p + 1)}><ChevronRight /></Button>
            </div>
          )}
        </>
      )}
      {editing && (
        <CoverPicker
          key={editing.id} clip={editing} onClose={() => setEditing(null)}
          onUpdated={(clip) => { setData((d) => d && { ...d, items: d.items.map((c) => (c.id === clip.id ? { ...c, ...clip } : c)) }); setEditing(null); }}
        />
      )}
    </div>
  );
}

function CoverPicker({ clip, onClose, onUpdated }: { clip: ClipRow; onClose: () => void; onUpdated: (clip: ClipDto) => void }) {
  const [time, setTime] = useState(() => clamp(clip.thumbnailTime - clip.start, 0, clip.durationSec));
  const take = useAsync(() => api.post<{ clip: ClipDto }>(`/api/clips/${clip.id}/thumbnail`, { time }, { timeoutMs: 120_000 }), {
    successMessage: 'Capa trocada', onSuccess: (r) => onUpdated((r as { clip: ClipDto }).clip),
  });
  const at = clip.start + time;
  // Fixed: a new address on every step would load the video again.
  const [src] = useState(`/api/projects/${clip.projectId}/source#t=${at}`);
  return (
    <Dialog open onOpenChange={(open) => !open && !take.pending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Trocar a capa</DialogTitle>
          <DialogDescription>Deslize até o quadro que você quer. A foto sai com o mesmo enquadramento do clipe.</DialogDescription>
        </DialogHeader>
        <div className="relative mx-auto h-[min(46dvh,420px)] overflow-hidden rounded-2xl bg-black" style={{ aspectRatio: clip.aspectRatio.replace(':', ' / ') }}>
          <video
            src={src} poster={clip.thumbnailKey ? localFileUrl(clip.thumbnailKey) : undefined}
            preload="metadata" muted playsInline className="size-full object-cover"
            ref={(node) => { if (node && Math.abs(node.currentTime - at) > 0.15) node.currentTime = at; }}
          />
          {take.pending && <div className="absolute inset-0 grid place-items-center bg-black/60"><Spinner className="size-7 text-white" /></div>}
        </div>
        <Slide label="Momento" value={time} min={0} max={Math.max(0.1, clip.durationSec)} step={0.05} format={(v) => formatTimecode(v, 2)} onChange={setTime} disabled={take.pending} />
        <div className="flex justify-center gap-2">
          {[0, 0.25, 0.5, 0.75].map((f) => <Chip key={f} disabled={take.pending} onClick={() => setTime(clip.durationSec * f)}>{f === 0 ? 'Início' : `${f * 100}%`}</Chip>)}
        </div>
        <Button size="lg" className="w-full" loading={take.pending} onClick={() => void take.run()}>{!take.pending && <Camera />} Usar este quadro</Button>
      </DialogContent>
    </Dialog>
  );
}
