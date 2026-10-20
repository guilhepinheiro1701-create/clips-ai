'use client';

/**
 * Montages: join a project's rendered clips into one video — a highlight
 * reel for YouTube, or a "best of the stream" Short.
 */
import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Download, Film, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useAsync } from '@/hooks/use-async';
import { api } from '@/lib/client/api';
import { formatBytes, formatTimecode } from '@/lib/utils';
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
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 gap-1.5 text-xs"
        onClick={() => setOpen(true)}
        title={ready.length < 2 ? 'Render at least two clips to join them into a montage.' : undefined}
      >
        <Film className="size-3.5" />
        Montage
      </Button>
      <MontageDialog
        open={open}
        onOpenChange={setOpen}
        projectId={projectId}
        clips={clips}
        onCreated={() => {
          setOpen(false);
          void load();
        }}
      />
      {montages.length > 0 && (
        <div className="basis-full space-y-2">
          {montages.map((m) => (
            <MontageRow key={m.id} montage={m} onDeleted={() => setMontages((prev) => prev.filter((x) => x.id !== m.id))} />
          ))}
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
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
      <Film className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{montage.name}</p>
        <p className="text-xs text-muted-foreground">
          {montage.clipIds.length} clips · {montage.aspectRatio} · {montage.transition === 'fade' ? 'crossfades' : 'straight cuts'}
          {montage.status === 'COMPLETED' && ` · ${formatTimecode(montage.durationSec, 0)} · ${formatBytes(montage.sizeBytes)}`}
        </p>
        {busy && <Progress value={montage.progress} className="mt-2 h-1.5" />}
        {montage.status === 'FAILED' && <p className="mt-1 text-xs text-destructive">{montage.errorMessage ?? 'Failed.'}</p>}
      </div>
      {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      {montage.status === 'COMPLETED' && montage.url && (
        <Button asChild size="sm" variant="secondary" className="h-8 gap-1.5 text-xs">
          <a href={montage.url} download={`${montage.name}.mp4`}>
            <Download className="size-3.5" />
            Download
          </a>
        </Button>
      )}
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-8"
        aria-label="Delete montage"
        disabled={remove.pending || busy}
        onClick={() => void remove.run()}
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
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
    toast.success('Making the montage — it appears above the clips when it is ready.');
    onCreated();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Make a montage</DialogTitle>
          <DialogDescription>
            Joins rendered clips into one video, exactly as they were exported — captions, framing and music included.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[45vh] space-y-1 overflow-y-auto pr-1">
          {order.map((id, i) => {
            const clip = byId.get(id);
            if (!clip) return null;
            const ok = rendered(clip);
            return (
              <div key={id} className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-accent/40">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  aria-label={`Include ${clip.title}`}
                  checked={picked.has(id)}
                  disabled={!ok}
                  onChange={(e) =>
                    setPicked((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(id);
                      else next.delete(id);
                      return next;
                    })
                  }
                />
                <span className={`min-w-0 flex-1 truncate text-sm ${ok ? '' : 'text-muted-foreground'}`}>
                  {clip.title}
                  {!ok && <span className="ml-1 text-xs">(not rendered)</span>}
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">{formatTimecode(clip.durationSec, 0)}</span>
                <Button type="button" size="icon" variant="ghost" className="size-7" aria-label="Move up" disabled={i === 0} onClick={() => move(id, -1)}>
                  <ArrowUp className="size-3.5" />
                </Button>
                <Button type="button" size="icon" variant="ghost" className="size-7" aria-label="Move down" disabled={i === order.length - 1} onClick={() => move(id, 1)}>
                  <ArrowDown className="size-3.5" />
                </Button>
              </div>
            );
          })}
        </div>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="montage-name">Name</Label>
            <Input id="montage-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={`Montage of ${chosen.length} clips`} maxLength={120} />
          </div>
          <ToggleGroup type="single" variant="outline" size="sm" value={transition} onValueChange={(v) => v && setTransition(v as 'fade' | 'cut')}>
            <ToggleGroupItem value="fade" className="px-3 text-xs">
              Crossfade
            </ToggleGroupItem>
            <ToggleGroupItem value="cut" className="px-3 text-xs">
              Straight cut
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        <DialogFooter className="items-center gap-2 sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {chosen.length} clips · about {formatTimecode(Math.max(0, total), 0)}
          </span>
          <Button type="button" loading={create.pending} disabled={chosen.length < 2} onClick={() => void create.run()}>
            Make montage
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
