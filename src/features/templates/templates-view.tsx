'use client';

/**
 * Caption styles. Each card runs the same overlay the editor and the renderer
 * use, so what it shows is what a clip gets, not a picture that goes stale.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, Trash2, Type } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Panel } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { CaptionOverlay } from '@/features/editor/caption-overlay';
import { CaptionStylePanel } from '@/features/editor/caption-style-panel';
import { useAsync } from '@/hooks/use-async';
import { applyKeywordEmphasis } from '@/lib/captions/build';
import { mergeCaptionStyle } from '@/lib/captions/presets';
import { api, describeError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { presetNote } from '@/lib/words';
import type { CaptionCue, CaptionPreset, CaptionStyleConfig } from '@/types';

interface StyleRow { id: string; name: string; presetKey: string | null; isSystem: boolean; config: CaptionStyleConfig }

/** The line every card plays, about four words a second. */
function sampleCues(): CaptionCue[] {
  const words = ['Essa', 'jogada', 'mudou', 'tudo', 'na', 'final'];
  const per = 0.42;
  const cues: CaptionCue[] = [{ start: 0, end: words.length * per, text: words.join(' '), words: words.map((w, i) => ({ w, s: i * per, e: (i + 1) * per })) }];
  applyKeywordEmphasis(cues, ['jogada', 'final']);
  return cues;
}

export function TemplatesView() {
  const [styles, setStyles] = useState<StyleRow[] | null>(null);
  const [presets, setPresets] = useState<CaptionPreset[]>([]);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [selected, setSelected] = useState<StyleRow | null>(null);
  const [draft, setDraft] = useState<CaptionStyleConfig | null>(null);
  const [deleting, setDeleting] = useState<StyleRow | null>(null);
  const [time, setTime] = useState(0);
  const cues = useMemo(sampleCues, []);
  const loop = cues[0]!.end + 0.6;

  // One clock for every card, so they all say the same word at once.
  useEffect(() => {
    let raf = 0;
    const started = performance.now();
    const tick = () => {
      setTime(((performance.now() - started) / 1000) % loop);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loop]);

  const load = useCallback(async () => {
    try {
      setError(null);
      const data = await api.get<{ styles: StyleRow[]; presets: CaptionPreset[] }>('/api/caption-styles');
      setStyles(data.styles);
      setPresets(data.presets);
    } catch (err) {
      setError(describeError(err));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const save = useAsync(
    async () => {
      if (!selected || !draft) return null;
      return selected.isSystem
        ? api.post<{ style: StyleRow }>('/api/caption-styles', { name: `${selected.name} (meu)`, presetKey: selected.presetKey ?? undefined, config: draft })
        : api.patch<{ style: StyleRow }>(`/api/caption-styles/${selected.id}`, { config: draft });
    },
    {
      onSuccess: (result) => {
        const row = (result as { style: StyleRow } | null)?.style;
        toast.success(selected?.isSystem ? 'Salvo nos seus estilos' : 'Estilo salvo');
        if (row) setSelected(row);
        void load();
      },
    },
  );

  const remove = useAsync(async () => { if (deleting) await api.delete(`/api/caption-styles/${deleting.id}`); }, {
    successMessage: 'Estilo apagado',
    onSuccess: () => {
      if (selected?.id === deleting?.id) { setSelected(null); setDraft(null); }
      setDeleting(null);
      void load();
    },
  });

  if (error) return <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />;

  const mine = styles?.filter((s) => !s.isSystem) ?? [];
  const grid = (rows: StyleRow[]) => (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {rows.map((s) => {
        const preset = presets.find((p) => p.key === s.presetKey);
        return (
          <StyleCard
            key={s.id} style={s} config={selected?.id === s.id && draft ? draft : s.config} cues={cues} time={time} selected={selected?.id === s.id} note={s.isSystem && preset ? presetNote(preset) : undefined}
            onSelect={() => { setSelected(s); setDraft(s.config); }} onDelete={s.isSystem ? undefined : () => setDeleting(s)}
          />
        );
      })}
    </div>
  );

  return (
    <div className="space-y-7">
      <PageHeader title="Legendas" description="Escolha um modelo e ajuste do seu jeito. O que aparece aqui é o que sai no vídeo." />
      <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-7">
          {mine.length > 0 && <Panel title="Seus estilos" bare>{grid(mine)}</Panel>}
          <Panel title="Modelos" bare>
            {styles ? grid(styles.filter((s) => s.isSystem)) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="aspect-[4/5] rounded-2xl" />)}</div>
            )}
          </Panel>
        </div>
        <aside className="no-scrollbar min-w-0 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-48px)] lg:overflow-y-auto">
          {selected && draft ? (
            <div className="space-y-6">
              <div className="glass-float sticky top-0 z-10 flex items-center gap-3 rounded-2xl p-3 pl-5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[17px] font-semibold leading-[23px]">{selected.name}</p>
                  {selected.isSystem && <p className="text-[13px] leading-[18px] text-muted-foreground">Salvar cria uma cópia sua</p>}
                </div>
                <Button loading={save.pending} onClick={() => void save.run()}>{!save.pending && (selected.isSystem ? <Copy /> : <Check />)}{selected.isSystem ? 'Salvar cópia' : 'Salvar'}</Button>
              </div>
              <CaptionStylePanel
                style={draft} activePreset={selected.presetKey ?? undefined} onChange={(patch) => setDraft((d) => (d ? mergeCaptionStyle(d, patch) : d))}
                onPreset={(key) => { const p = presets.find((x) => x.key === key); if (p) setDraft(p.config); }}
              />
            </div>
          ) : <Panel><EmptyState icon={Type} title="Escolha um estilo" description="Toque num cartão para mudar letra, cores, posição e movimento." className="py-10" /></Panel>}
        </aside>
      </div>
      <ConfirmDialog
        open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)} title={`Apagar “${deleting?.name}”?`} description="Os clipes que já usam este estilo continuam iguais."
        confirmLabel="Apagar" destructive loading={remove.pending} onConfirm={() => void remove.run()}
      />
    </div>
  );
}

function StyleCard({ style, config, cues, time, selected, note, onSelect, onDelete }: {
  style: StyleRow; config: CaptionStyleConfig; cues: CaptionCue[]; time: number; selected: boolean; note?: string; onSelect: () => void; onDelete?: () => void;
}) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!box) return;
    const seen = new ResizeObserver(() => setHeight(box.clientHeight));
    seen.observe(box);
    return () => seen.disconnect();
  }, [box]);
  return (
    <div className="group relative min-w-0">
      <button type="button" onClick={onSelect} aria-pressed={selected} className={cn('glass-link relative block size-full overflow-hidden text-left', selected && 'after:pointer-events-none after:absolute after:inset-0 after:rounded-2xl after:shadow-[inset_0_0_0_2px_oklch(0.74_0.15_var(--hue))]')}>
        {/* The frame is a whole 9:16 clip; the card shows the part the captions are on. */}
        <span className="relative block aspect-[4/5] overflow-hidden bg-[radial-gradient(90%_60%_at_50%_30%,oklch(0.42_0.07_var(--hue)),oklch(0.16_0.02_var(--hue)))]">
          <div ref={setBox} className={cn('stage-type absolute inset-x-0 aspect-[9/16]', config.position === 'top' ? 'top-0' : config.position === 'center' ? 'top-1/2 -translate-y-1/2' : 'bottom-0')}>
            {height > 0 && <CaptionOverlay cues={cues} style={config} aspectRatio="9:16" time={time} previewHeight={height} />}
          </div>
        </span>
        <span className="block p-4">
          <span className="block truncate text-[15px] font-medium leading-[21px]">{style.name}</span>
          {note && <span className="mt-0.5 line-clamp-2 text-[13px] leading-[18px] text-muted-foreground">{note}</span>}
        </span>
      </button>
      {onDelete && (
        <button type="button" onClick={onDelete} aria-label={`Apagar ${style.name}`} className="press absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-black/50 text-white backdrop-blur hover:bg-black/70">
          <Trash2 className="size-4" />
        </button>
      )}
    </div>
  );
}
