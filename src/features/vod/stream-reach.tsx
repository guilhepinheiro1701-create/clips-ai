'use client';

/**
 * Stretching a stream clip past the part of the broadcast downloaded around
 * it.
 *
 * Inside that part the timeline handles do everything. At its edges these
 * buttons take over: a few seconds more before or after. When the extra is
 * already downloaded the trim is applied on the spot; when it is not, that
 * part of the stream is fetched in the background (a job the user can watch)
 * and the editor reloads with the clip on it.
 */
import { useState } from 'react';
import { ChevronsLeft, ChevronsRight, Radio } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { api, describeError } from '@/lib/client/api';
import { useJob } from '@/hooks/use-job';
import { formatStreamTime } from '@/vod/clock';
import type { VodSection } from '@/vod/types';

const STEPS = [15, 30, 60];

export function StreamReach({
  clipId,
  section,
  vodDurationSec,
  start,
  end,
  dirty,
  save,
  onLocalTrim,
  onFetched,
}: {
  clipId: string;
  section: VodSection;
  vodDurationSec: number;
  start: number;
  end: number;
  dirty: boolean;
  save: () => Promise<unknown>;
  onLocalTrim: (start: number, end: number) => void;
  onFetched: () => void;
}) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const { job } = useJob(jobId, {
    onComplete: (finished) => {
      setJobId(null);
      if (finished.status === 'COMPLETED') {
        toast.success('Clip extended', { description: 'That part of the stream is now in the editor.' });
        onFetched();
      } else if (finished.status === 'FAILED') {
        toast.error('Could not fetch that part of the stream', { description: finished.errorMessage ?? undefined });
      }
    },
  });

  const toVod = (t: number) => section.vodStart + (t - section.start);
  const clipVodStart = toVod(start);
  const clipVodEnd = toVod(end);
  const running = Boolean(jobId) || asking;

  const extend = async (before: number, after: number) => {
    const newStart = start - before;
    const newEnd = end + after;
    // Already downloaded: just a trim.
    if (newStart >= section.start - 0.01 && newEnd <= section.end + 0.01) {
      onLocalTrim(Math.max(section.start, newStart), Math.min(section.end, newEnd));
      return;
    }
    setAsking(true);
    try {
      // The job moves the clip as it is saved; unsaved edits go first.
      if (dirty) await save();
      const res = await api.post<{ jobId: string }>(`/api/clips/${clipId}/extend`, {
        before: Math.min(before, clipVodStart),
        after: Math.min(after, vodDurationSec - clipVodEnd),
      });
      setJobId(res.jobId);
    } catch (err) {
      const d = describeError(err);
      toast.error(d.title, { description: d.message });
    } finally {
      setAsking(false);
    }
  };

  const atStreamStart = clipVodStart <= 0.5;
  const atStreamEnd = clipVodEnd >= vodDurationSec - 0.5;
  const step = job?.steps.find((s) => s.status === 'RUNNING');

  // One row: the editor's column has no height to spare, and the stream
  // times are already in the timeline's readout above.
  return (
    <div
      className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-dashed border-border px-2 py-1"
      title={`On the stream at ${formatStreamTime(clipVodStart)} – ${formatStreamTime(clipVodEnd)}. Drag the handles to trim; these buttons reach past what was downloaded, fetching more of the stream when needed.`}
    >
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Radio className="size-3.5 shrink-0" aria-hidden />
        <span className="sr-only sm:not-sr-only 2xl:inline">Extend</span>
      </span>
      {running ? (
        <div className="flex min-w-40 flex-1 items-center gap-2 text-xs text-muted-foreground">
          <Spinner className="size-3.5" />
          <span className="shrink-0">{step?.label ?? 'Starting…'}</span>
          <Progress value={job?.progress ?? 0} className="h-1 flex-1" />
        </div>
      ) : (
        <div className="flex flex-1 flex-wrap items-center justify-end gap-0.5">
          {STEPS.map((s) => (
            <Button
              key={`b${s}`}
              variant="ghost"
              size="sm"
              className="h-7 gap-0.5 px-1 text-xs"
              disabled={atStreamStart}
              onClick={() => void extend(s, 0)}
              aria-label={`Start ${s} seconds earlier`}
            >
              <ChevronsLeft className="size-3" />
              {s}s
            </Button>
          ))}
          <span className="mx-0.5 h-4 w-px bg-border" aria-hidden />
          {STEPS.map((s) => (
            <Button
              key={`a${s}`}
              variant="ghost"
              size="sm"
              className="h-7 gap-0.5 px-1 text-xs"
              disabled={atStreamEnd}
              onClick={() => void extend(0, s)}
              aria-label={`End ${s} seconds later`}
            >
              {s}s
              <ChevronsRight className="size-3" />
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
