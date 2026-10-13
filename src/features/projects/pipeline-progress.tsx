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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ScrollArea } from '@/components/ui/scroll-area';
import { AnimatePresence, motion } from 'motion/react';
import { AnimatedCircularProgressBar } from '@/components/magicui/animated-circular-progress-bar';
import { AnimatedShinyText } from '@/components/magicui/animated-shiny-text';
import { BorderBeam } from '@/components/magicui/border-beam';
import SiriOrb from '@/components/smoothui/siri-orb';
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

  const title = running
    ? job.status === 'PENDING'
      ? 'Waiting for a worker…'
      : `${formatStage(job.stage)}…`
    : failed
      ? 'Processing failed'
      : cancelled
        ? 'Processing cancelled'
        : 'Analysis complete';
  // The newest informational line, shown live under the title: what the
  // worker is actually doing, not just which stage it is in.
  const latest = [...job.logs].reverse().find((l) => l.level === 'info' || l.level === 'warn');

  return (
    <Card className={cn('relative overflow-hidden', failed && 'border-destructive/30', cancelled && 'border-warning/30')}>
      {running && <BorderBeam size={140} duration={6} colorFrom="hsl(var(--foreground))" colorTo="hsl(var(--muted-foreground) / 0.4)" />}
      <CardContent className="space-y-5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <AnimatedCircularProgressBar
              value={Math.round(job.progress)}
              gaugePrimaryColor={failed ? 'hsl(var(--destructive))' : cancelled ? 'hsl(var(--warning))' : 'hsl(var(--primary))'}
              gaugeSecondaryColor="hsl(var(--muted))"
              className="size-16 shrink-0 text-sm [&_[data-current-value]]:after:text-[10px] [&_[data-current-value]]:after:content-['%']"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {running && <SiriOrb size="22px" state="thinking" />}
                {failed && <AlertCircle className="size-4 shrink-0 text-destructive" />}
                {cancelled && <Ban className="size-4 shrink-0 text-warning" />}
                <AnimatePresence mode="wait" initial={false}>
                  <motion.h2
                    key={title}
                    className="text-base font-semibold"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.2 }}
                  >
                    {title}
                  </motion.h2>
                </AnimatePresence>
              </div>
              {running && latest && (
                <AnimatePresence mode="wait" initial={false}>
                  <motion.p
                    key={latest.id}
                    className="mt-1 line-clamp-1 max-w-xl text-xs text-muted-foreground"
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.25 }}
                    title={latest.message}
                  >
                    {latest.message}
                  </motion.p>
                </AnimatePresence>
              )}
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
        <ol className="relative space-y-0.5">
          {job.steps.map((step, i) => (
            <StepRow key={step.key} step={step} last={i === job.steps.length - 1} />
          ))}
        </ol>

        {/* Logs */}
        <Collapsible open={showLogs} onOpenChange={setShowLogs} className="border-t border-border pt-3">
          <CollapsibleTrigger className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="size-3.5" />
              Job log ({job.logs.length})
            </span>
            <ChevronDown className={cn('size-3.5 transition-transform', showLogs && 'rotate-180')} />
          </CollapsibleTrigger>

          <CollapsibleContent>
            <ScrollArea className="mt-3 h-64 rounded-lg border border-border bg-background/60">
              <div className="p-3">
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
            </ScrollArea>
          </CollapsibleContent>
        </Collapsible>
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

function StepRow({ step, last }: { step: JobDto['steps'][number]; last: boolean }) {
  const done = step.status === 'COMPLETED';
  const active = step.status === 'RUNNING';
  const icon = done ? (
    <Check className="size-3 text-white" strokeWidth={3} />
  ) : active ? (
    <Loader2 className="size-3 animate-spin text-primary" />
  ) : step.status === 'FAILED' ? (
    <AlertCircle className="size-3.5 text-destructive" />
  ) : step.status === 'SKIPPED' ? (
    <Circle className="size-3 text-warning" />
  ) : step.status === 'CANCELLED' ? (
    <Ban className="size-3 text-muted-foreground" />
  ) : (
    <span className="size-1.5 rounded-full bg-muted-foreground/40" />
  );

  return (
    <li className="relative flex items-center gap-3 rounded-md py-1.5 pl-1 pr-1">
      {/* The rail between steps, filled once the step above it is done. */}
      {!last && (
        <span
          className={cn(
            'absolute left-[13px] top-[26px] h-[calc(100%-14px)] w-px transition-colors duration-500',
            done ? 'bg-success/60' : 'bg-border',
          )}
          aria-hidden
        />
      )}
      <motion.span
        className={cn(
          'relative z-10 grid size-5 shrink-0 place-items-center rounded-full',
          done && 'bg-success',
          active && 'bg-primary/15 ring-2 ring-primary/40',
          !done && !active && 'bg-muted',
        )}
        initial={false}
        animate={done ? { scale: [1.25, 1] } : { scale: 1 }}
        transition={{ duration: 0.3 }}
      >
        {icon}
      </motion.span>

      <span
        className={cn(
          'flex-1 text-sm',
          done && 'text-muted-foreground',
          step.status === 'PENDING' && 'text-muted-foreground/60',
          step.status === 'FAILED' && 'font-medium text-destructive',
        )}
      >
        {active ? <AnimatedShinyText className="mx-0 font-medium text-foreground/80">{step.label}</AnimatedShinyText> : step.label}
        {step.status === 'SKIPPED' && <span className="ml-2 text-xs text-warning">skipped</span>}
      </span>

      {active && step.progress > 0 && (
        <span className="w-24 shrink-0">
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
