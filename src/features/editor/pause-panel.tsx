'use client';

/**
 * Jump cuts: take out the silence between words and, if asked, hesitations
 * ("um", "éé") and stutters.
 *
 * The server finds them, since it needs the word timings and the audio. They
 * come back as ranges kept in the editor's own state, so this is undoable
 * like any other edit and the preview skips exactly what the render cuts.
 */
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Panel, Status } from '@/components/glass';
import { Slide, Toggle } from '@/components/glass/controls';
import { Button } from '@/components/ui/button';
import { useAsync } from '@/hooks/use-async';
import { api } from '@/lib/client/api';
import { clipRemovals, outputDuration, type PauseSettings, type TimeRange } from '@/lib/pauses';
import { count } from '@/lib/words';

type FindSettings = Pick<PauseSettings, 'minPauseSec' | 'fillers' | 'repeats'>;
const sec = (v: number, digits = 1) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })} s`;

export function PausePanel({ clipId, start, end, pauses, onChange }: { clipId: string; start: number; end: number; pauses: PauseSettings; onChange: (pauses: PauseSettings) => void }) {
  const find = useAsync(async (settings: FindSettings) => {
    const fillers = Boolean(settings.fillers);
    const repeats = Boolean(settings.repeats);
    const { ranges } = await api.post<{ ranges: TimeRange[] }>(`/api/clips/${clipId}/pauses`, { minPauseSec: settings.minPauseSec, fillers, repeats, start, end });
    onChange({ enabled: true, minPauseSec: settings.minPauseSec, fillers, repeats, ranges });
    if (!ranges.length) toast.info('Nada para cortar neste clipe.');
  });
  const now: FindSettings = { minPauseSec: pauses.minPauseSec, fillers: pauses.fillers, repeats: pauses.repeats };
  const removed = pauses.enabled ? clipRemovals(pauses.ranges, start, end) : [];
  const before = end - start;
  const busy = find.pending;

  return (
    <Panel title="Pausas" trailing={busy && <Status tone="working">Procurando</Status>} className="space-y-2 px-5 py-2.5">
      <Toggle title="Cortar o silêncio" detail="Só trechos quietos: risada e som ficam." checked={pauses.enabled} disabled={busy} onChange={(on) => (on ? void find.run(now) : onChange({ ...pauses, enabled: false }))} />
      {pauses.enabled && (
        <>
          <Toggle title="Cortar hesitações" detail="“éé”, “hã”, “um”" checked={Boolean(pauses.fillers)} disabled={busy} onChange={(on) => void find.run({ ...now, fillers: on })} />
          <Toggle title="Cortar repetições" detail="“eu eu acho”" checked={Boolean(pauses.repeats)} disabled={busy} onChange={(on) => void find.run({ ...now, repeats: on })} />
          <Slide className="py-2" label="Pausa mínima" value={pauses.minPauseSec} min={0.3} max={2} step={0.05} disabled={busy} format={(v) => sec(v, 2)} onChange={(minPauseSec) => onChange({ ...pauses, minPauseSec })} onCommit={(minPauseSec) => void find.run({ ...now, minPauseSec })} />
          <div className="flex items-center justify-between gap-3 pb-2">
            <p className="text-[13px] tabular-nums text-muted-foreground">{count(removed.length, 'corte')} · {sec(before)} → {sec(outputDuration(before, removed))}</p>
            {/* Trimming the clip leaves new stretches unsearched. */}
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void find.run(now)}><RefreshCw /> Procurar de novo</Button>
          </div>
        </>
      )}
    </Panel>
  );
}
