'use client';

/**
 * Jump cuts: remove the pauses between words.
 *
 * The pauses are found on the server — it needs the word timings and the
 * audio — and come back as ranges that go into the editor's own state, so
 * turning this on is undoable like any other edit and the preview can skip
 * exactly what the render will cut.
 */
import { Loader2, RefreshCw, Scissors } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { useAsync } from '@/hooks/use-async';
import { api } from '@/lib/client/api';
import { clipRemovals, outputDuration, type PauseSettings, type TimeRange } from '@/lib/pauses';

interface PausePanelProps {
  clipId: string;
  start: number;
  end: number;
  pauses: PauseSettings;
  onChange: (pauses: PauseSettings) => void;
}

interface PausesResponse {
  ranges: TimeRange[];
  judgedByLoudness: boolean;
}

export function PausePanel({ clipId, start, end, pauses, onChange }: PausePanelProps) {
  const find = useAsync(
    async (minPauseSec: number) => {
      const data = await api.post<PausesResponse>(`/api/clips/${clipId}/pauses`, { minPauseSec, start, end });
      onChange({ enabled: true, minPauseSec, ranges: data.ranges });
      if (!data.ranges.length) toast.info('No pauses that long in this clip.');
      return data;
    },
  );

  const removed = pauses.enabled ? clipRemovals(pauses.ranges, start, end) : [];
  const before = end - start;
  const after = outputDuration(before, removed);

  return (
    <section className="space-y-3 border-t border-border pt-4">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <Label htmlFor="remove-pauses" className="flex items-center gap-1.5 text-sm">
            <Scissors className="size-3.5 text-muted-foreground" />
            Remove pauses
          </Label>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Cuts the dead air between sentences. Quiet gaps only — a laugh or a sound in a gap is kept.
          </p>
        </div>
        {find.pending ? (
          <Loader2 className="mt-1 size-4 animate-spin text-muted-foreground" />
        ) : (
          <Switch
            id="remove-pauses"
            checked={pauses.enabled}
            onCheckedChange={(on) => (on ? void find.run(pauses.minPauseSec) : onChange({ ...pauses, enabled: false }))}
          />
        )}
      </div>

      {pauses.enabled && (
        <div className="space-y-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="min-pause" className="text-sm">
                Shortest pause cut
              </Label>
              <span className="text-xs tabular-nums text-muted-foreground">{pauses.minPauseSec.toFixed(2)}s</span>
            </div>
            <Slider
              id="min-pause"
              min={0.3}
              max={2}
              step={0.05}
              value={[pauses.minPauseSec]}
              disabled={find.pending}
              onValueChange={([v]) => onChange({ ...pauses, minPauseSec: v })}
              onValueCommit={([v]) => void find.run(v)}
            />
          </div>

          <div className="flex items-center justify-between rounded-md bg-muted/60 px-2.5 py-2 text-xs">
            <span className="text-muted-foreground">
              {removed.length} {removed.length === 1 ? 'cut' : 'cuts'} · {before.toFixed(1)}s → {after.toFixed(1)}s
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              disabled={find.pending}
              onClick={() => void find.run(pauses.minPauseSec)}
            >
              <RefreshCw className="size-3" />
              Find again
            </Button>
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Cut pauses are hatched on the timeline and skipped in the preview. After changing the trim, find them again.
          </p>
        </div>
      )}
    </section>
  );
}
