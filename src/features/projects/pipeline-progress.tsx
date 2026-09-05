'use client';

/**
 * The live pipeline view.
 *
 * Every tick and percentage here comes from persisted job state. If the worker
 * stops, this stops — which is the point: the user is never shown progress that
 * is not happening.
 */
import { useState } from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  ChevronDown,
  Circle,
  Loader2,
  RotateCcw,
  Terminal,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { formatStage } from './project-card';
import { useAsync } from '@/hooks/use-async';
import { cn, formatDuration } from '@/lib/utils';
import type { JobDto } from '@/services/job-dto';

export function PipelineProgress({
  job,
  streaming,
  onCancel,
  onRetry,
}: {
  job: JobDto;
  streaming: boolean;
  onCancel: () => Promise<void>;
  onRetry: () => Promise<void>;
}) {
  const [showLogs, setShowLogs] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const cancel = useAsync(onCancel, {
    successMessage: 'Cancelling — the worker will stop at its next checkpoint.',
    onSuccess: () => setConfirmCancel(false),
  });
  const retry = useAsync(onRetry, { successMessage: 'Job re-queued. Completed steps are kept.' });

  const running = job.status === 'RUNNING' || job.status === 'PENDING';
  const failed = job.status === 'FAILED';
  const cancelled = job.status === 'CANCELLED';

  return (
    <Card className={cn(failed && 'border-destructive/30', cancelled && 'border-warning/30')}>
      <CardContent className="space-y-5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {running && <Loader2 className="size-4 shrink-0 animate-spin text-primary" />}
              {failed && <AlertCircle className="size-4 shrink-0 text-destructive" />}
              {cancelled && <Ban className="size-4 shrink-0 text-warning" />}
              <h2 className="text-base font-semibold">
                {running
                  ? job.status === 'PENDING'
                    ? 'Waiting for a worker…'
                    : `${formatStage(job.stage)}…`
                  : failed
                    ? 'Processing failed'
                    : cancelled
                      ? 'Processing cancelled'
                      : 'Analysis complete'}
              </h2>
            </div>

            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="tabular">Elapsed {formatDuration(job.elapsedSec)}</span>
              {job.attempts > 1 && (
                <span>
                  Attempt {job.attempts} of {job.maxAttempts}
                </span>
              )}
              {running && (
                <span className="inline-flex items-center gap-1">
                  {streaming ? (
                    <>
                      <Wifi className="size-3 text-success" />
                      Live
                    </>
                  ) : (
                    <>
                      <WifiOff className="size-3" />
                      Polling
                    </>
                  )}
                </span>
              )}
            </p>
          </div>

          <div className="flex shrink-0 gap-2">
            {running && (
              <Button variant="outline" size="sm" onClick={() => setConfirmCancel(true)}>
                <Ban className="size-3.5" />
                Cancel
              </Button>
            )}
            {(failed || cancelled) && (
              <Button variant="default" size="sm" loading={retry.pending} onClick={() => void retry.run()}>
                <RotateCcw className="size-3.5" />
                Retry
              </Button>
            )}
          </div>
        </div>

        {/* Overall progress */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium">Progress</span>
            <span className="tabular text-muted-foreground">{Math.round(job.progress)}%</span>
          </div>
          <Progress
            value={job.progress}
            indeterminate={job.status === 'PENDING'}
            indicatorClassName={cn(failed && 'bg-destructive bg-none', cancelled && 'bg-warning bg-none')}
          />
        </div>

        {/* Error */}
        {job.errorMessage && (
          <div className="rounded-lg border border-destructive/25 bg-destructive/10 p-3">
            <p className="text-sm font-medium text-destructive">{job.errorMessage}</p>
            {job.errorCode && (
              <p className="mt-1 font-mono text-[11px] text-muted-foreground">code: {job.errorCode}</p>
            )}
          </div>
        )}

        {/* Steps */}
        <ol className="space-y-1">
          {job.steps.map((step) => (
            <StepRow key={step.key} step={step} />
          ))}
        </ol>

        {/* Logs */}
        <div className="border-t border-border pt-3">
          <button
            onClick={() => setShowLogs((v) => !v)}
            aria-expanded={showLogs}
            className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="size-3.5" />
              Job log ({job.logs.length})
            </span>
            <ChevronDown className={cn('size-3.5 transition-transform', showLogs && 'rotate-180')} />
          </button>

          {showLogs && (
            <div className="mt-3 max-h-64 overflow-y-auto rounded-lg border border-border bg-background/60 p-3">
              {job.logs.length === 0 ? (
                <p className="text-xs text-muted-foreground">No log entries yet.</p>
              ) : (
                <ul className="space-y-1 font-mono text-[11px] leading-relaxed">
                  {job.logs.map((log) => (
                    <li key={log.id} className="flex gap-2">
                      <span className="shrink-0 text-muted-foreground/60">
                        {new Date(log.createdAt).toLocaleTimeString()}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 font-semibold uppercase',
                          log.level === 'error' && 'text-destructive',
                          log.level === 'warn' && 'text-warning',
                          log.level === 'info' && 'text-primary',
                          log.level === 'debug' && 'text-muted-foreground',
                        )}
                      >
                        {log.level}
                      </span>
                      <span className="min-w-0 break-words text-foreground/90">{log.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </CardContent>

      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel this analysis?"
        description="The worker stops at its next checkpoint. Finished steps are kept, so retrying later resumes rather than starting over."
        confirmLabel="Cancel analysis"
        cancelLabel="Keep running"
        destructive
        loading={cancel.pending}
        onConfirm={() => void cancel.run()}
      />
    </Card>
  );
}

function StepRow({ step }: { step: JobDto['steps'][number] }) {
  const icon =
    step.status === 'COMPLETED' ? (
      <Check className="size-3.5 text-success" />
    ) : step.status === 'RUNNING' ? (
      <Loader2 className="size-3.5 animate-spin text-primary" />
    ) : step.status === 'FAILED' ? (
      <AlertCircle className="size-3.5 text-destructive" />
    ) : step.status === 'SKIPPED' ? (
      <Circle className="size-3.5 text-warning" />
    ) : step.status === 'CANCELLED' ? (
      <Ban className="size-3.5 text-muted-foreground" />
    ) : (
      <Circle className="size-3.5 text-muted-foreground/40" />
    );

  return (
    <li className="flex items-center gap-2.5 rounded-md px-1 py-1">
      <span className="grid size-5 shrink-0 place-items-center">{icon}</span>

      <span
        className={cn(
          'flex-1 text-sm',
          step.status === 'COMPLETED' && 'text-muted-foreground',
          step.status === 'RUNNING' && 'font-medium text-foreground',
          step.status === 'PENDING' && 'text-muted-foreground/60',
          step.status === 'FAILED' && 'font-medium text-destructive',
        )}
      >
        {step.label}
        {step.status === 'SKIPPED' && <span className="ml-2 text-xs text-warning">skipped</span>}
      </span>

      {step.status === 'RUNNING' && step.progress > 0 && (
        <span className="w-20 shrink-0">
          <Progress value={step.progress * 100} className="h-1" />
        </span>
      )}

      {step.errorMessage && step.status === 'FAILED' && (
        <span className="max-w-[16rem] truncate text-xs text-destructive" title={step.errorMessage}>
          {step.errorMessage}
        </span>
      )}
    </li>
  );
}
