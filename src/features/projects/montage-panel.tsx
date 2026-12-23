'use client';

/**
 * Montages: join a project's rendered clips into one video — a highlight
 * reel for YouTube, or a "best of the stream" Short.
 */
import { inPortuguese } from '@/lib/errors-pt';
import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Download, Film, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Gem, Labelled, Ring, Row, Segments } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAsync } from '@/hooks/use-async';
import { api } from '@/lib/client/api';
import { cn, formatBytes, formatTimecode } from '@/lib/utils';
import type { ClipDto } from '@/services/clips';

interface MontageDto {
  id: string;
  name: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  progress: number;
  clipIds: string[];
  aspectRatio: string;
  transition: 'cut' | 'fade';
  durationSec: number;
  sizeBytes: number;
  errorMessage: string | null;
  url: string | null;
}

const rendered = (c: ClipDto) => c.render?.status === 'COMPLETED' && Boolean(c.render.outputKey);

export function MontagePanel({ projectId, clips }: { projectId: string; clips: ClipDto[] }) {
  const [montages, setMontages] = useState<MontageDto[]>([]);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.get<{ montages: MontageDto[] }>(`/api/projects/${projectId}/montages`);
      setMontages(data.montages);
    } catch {
      // The list is an extra; the clips work without it.
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const active = montages.some((m) => m.status === 'PENDING' || m.status === 'RUNNING');
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void load(), 2500);
    return () => clearInterval(timer);
  }, [active, load]);

  const ready = clips.filter(rendered);

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} title={ready.length < 2 ? 'Renderize pelo menos dois clipes para juntar.' : undefined}><Film /> Compilação</Button>
      <MontageDialog open={open} onOpenChange={setOpen} projectId={projectId} clips={clips} onCreated={() => { setOpen(false); void load(); }} />
      {montages.length > 0 && (
        <div className="glass basis-full p-2">
          {montages.map((m) => <MontageRow key={m.id} montage={m} onDeleted={() => setMontages((prev) => prev.filter((x) => x.id !== m.id))} />)}
        </div>
      )}
    </>
  );
}

function MontageRow({ montage, onDeleted }: { montage: MontageDto; onDeleted: () => void }) {
  const remove = useAsync(async () => {
    await api.delete(`/api/montages/${montage.id}`);
    onDeleted();
  });
  const busy = montage.status === 'PENDING' || montage.status === 'RUNNING';
  return (
    <Row
      lead={busy ? <Ring value={montage.progress / 100} size={44} width={4}>{Math.round(montage.progress)}%</Ring> : <Gem icon={Film} size={40} />}
      title={montage.name}
      detail={
        montage.status === 'FAILED'
          ? <span className="text-destructive">{inPortuguese(montage.errorMessage) ?? 'Falhou'}</span>
          : `${montage.clipIds.length} clipes · ${montage.aspectRatio} · ${montage.transition === 'fade' ? 'transição suave' : 'corte seco'}${montage.status === 'COMPLETED' ? ` · ${formatTimecode(montage.durationSec, 0)} · ${formatBytes(montage.sizeBytes)}` : ''}`
      }
      trail={
        <span className="flex shrink-0 items-center gap-1.5">
          {montage.status === 'COMPLETED' && montage.url && <Button asChild size="icon-sm" variant="secondary" aria-label="Baixar"><a href={montage.url} download={`${montage.name}.mp4`}><Download /></a></Button>}
          <Button size="icon-sm" variant="ghost" aria-label="Apagar compilação" disabled={remove.pending || busy} onClick={() => void remove.run()}><Trash2 /></Button>
        </span>
      }
    />
  );
}

function MontageDialog({
  open,
  onOpenChange,
  projectId,
  clips,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  clips: ClipDto[];
  onCreated: () => void;
}) {
  // In grid order (the pipeline's ranking); the rendered ones picked to start with.
  const [order, setOrder] = useState<string[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [transition, setTransition] = useState<'fade' | 'cut'>('fade');
  const [name, setName] = useState('');

  useEffect(() => {
    if (!open) return;
    const sorted = [...clips].sort((a, b) => a.index - b.index);
    setOrder(sorted.map((c) => c.id));
    setPicked(new Set(sorted.filter(rendered).map((c) => c.id)));
  }, [open, clips]);

  const byId = new Map(clips.map((c) => [c.id, c]));
  const chosen = order.filter((id) => picked.has(id));
  const total = chosen.reduce((s, id) => s + (byId.get(id)?.durationSec ?? 0), 0) - (transition === 'fade' ? 0.4 * Math.max(0, chosen.length - 1) : 0);

  const move = (id: string, by: number) =>
    setOrder((prev) => {
      const i = prev.indexOf(id);
      const j = i + by;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const create = useAsync(async () => {
    await api.post(`/api/projects/${projectId}/montages`, { clipIds: chosen, transition, name: name.trim() || undefined });
    toast.success('Juntando os clipes. O vídeo aparece aqui quando ficar pronto.');
    onCreated();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Juntar clipes</DialogTitle>
          <DialogDescription>Vira um vídeo só, igual aos renders: legenda, enquadramento e música.</DialogDescription>
        </DialogHeader>
        <div className="well max-h-[40vh] overflow-y-auto p-1.5">
          {order.map((id, i) => {
            const clip = byId.get(id);
            if (!clip) return null;
            const ok = rendered(clip);
            return (
              <div key={id} className="flex items-center gap-1 rounded-lg py-0.5 pl-3 pr-1 hover:bg-foreground/[0.05]">
                <label className={cn('flex min-h-10 min-w-0 flex-1 items-center gap-3', ok ? 'cursor-pointer' : 'text-foreground/50')}>
                  <input
                    type="checkbox" className="size-[18px] accent-[oklch(0.74_0.15_var(--hue))]" checked={picked.has(id)} disabled={!ok}
                    onChange={(e) =>
                      setPicked((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(id);
                        else next.delete(id);
                        return next;
                      })
                    }
                  />
                  <span className="min-w-0 flex-1 truncate text-[15px]">{clip.title}</span>
                  <span className="text-[13px] tabular-nums text-muted-foreground">{ok ? formatTimecode(clip.durationSec, 0) : 'sem render'}</span>
                </label>
                <Button size="icon-sm" variant="ghost" aria-label="Subir" disabled={i === 0} onClick={() => move(id, -1)}><ArrowUp /></Button>
                <Button size="icon-sm" variant="ghost" aria-label="Descer" disabled={i === order.length - 1} onClick={() => move(id, 1)}><ArrowDown /></Button>
              </div>
            );
          })}
        </div>
        <Labelled label="Nome" htmlFor="montage-name"><Input id="montage-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={`Compilação de ${chosen.length} clipes`} maxLength={120} /></Labelled>
        <Segments label="Transição" value={transition} onChange={setTransition} className="sm:w-full [&>button]:flex-1" options={[{ value: 'fade', label: 'Transição suave' }, { value: 'cut', label: 'Corte seco' }]} />
        <Button size="lg" loading={create.pending} disabled={chosen.length < 2} onClick={() => void create.run()}>
          Juntar {chosen.length} clipes, {formatTimecode(Math.max(0, total), 0)}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
