'use client';

/**
 * The analysis as it runs. Every tick and percentage comes from the stored
 * job, so if the worker stops, this stops: no progress is shown that is not
 * happening.
 */
import { inPortuguese } from '@/lib/errors-pt';
import { useState } from 'react';
import { AlertCircle, Ban, Check, ChevronDown, Loader2, RotateCcw, Terminal } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Ring, Status } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useAsync } from '@/hooks/use-async';
import { cn, formatDuration } from '@/lib/utils';
import { stageWord, stepWord } from '@/lib/words';
import type { JobDto } from '@/services/job-dto';

export function PipelineProgress({ job, streaming, onCancel, onRetry }: { job: JobDto; streaming: boolean; onCancel: () => Promise<void>; onRetry: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const cancel = useAsync(onCancel, { successMessage: 'Cancelando: para no próximo ponto seguro.', onSuccess: () => setAsking(false) });
  const retry = useAsync(onRetry, { successMessage: 'De volta à fila. As etapas prontas foram mantidas.' });

  const running = job.status === 'RUNNING' || job.status === 'PENDING';
  const failed = job.status === 'FAILED';
  const cancelled = job.status === 'CANCELLED';
  const title = running ? (job.status === 'PENDING' ? 'Na fila' : stageWord(job.stage)) : failed ? 'A análise falhou' : cancelled ? 'Análise cancelada' : 'Análise concluída';
  // The newest line of the log: what the worker is doing, not just its stage.
  const latest = [...job.logs].reverse().find((l) => l.level === 'info' || l.level === 'warn');

  return (
    <section className="glass space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-5">
        <Ring value={job.progress / 100} size={84} width={7}><span className="text-[17px] font-semibold">{Math.round(job.progress)}%</span></Ring>
        <div className="min-w-0 flex-1 basis-56">
          <AnimatePresence mode="wait" initial={false}>
            <motion.h2 key={title} className="text-[22px] font-semibold leading-7" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
              {title}
            </motion.h2>
          </AnimatePresence>
          {running && latest && <p className="mt-0.5 line-clamp-2 text-[15px] leading-[21px] text-muted-foreground" title={latest.message}>{latest.message}</p>}
          <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-foreground/55">
            <span className="tabular-nums">{formatDuration(job.elapsedSec)}</span>
            {job.attempts > 1 && <span>Tentativa {job.attempts} de {job.maxAttempts}</span>}
            {running && <Status tone={streaming ? 'good' : 'quiet'}>{streaming ? 'Ao vivo' : 'Atualizando aos poucos'}</Status>}
          </p>
        </div>
        {running && <Button variant="outline" onClick={() => setAsking(true)}><Ban /> Cancelar</Button>}
        {(failed || cancelled) && <Button loading={retry.pending} onClick={() => void retry.run()}><RotateCcw /> Tentar de novo</Button>}
      </div>

      {job.errorMessage && (
        <div className="rounded-xl bg-destructive/10 p-4">
          <p className="text-[15px] font-medium text-destructive">{inPortuguese(job.errorMessage)}</p>
          {job.errorCode && <p className="mt-1 font-mono text-[12px] text-muted-foreground">{job.errorCode}</p>}
        </div>
      )}

      <ol className="grid gap-x-8 gap-y-1 sm:grid-cols-2 xl:grid-cols-3">{job.steps.map((step) => <Step key={step.key} step={step} />)}</ol>

      <Collapsible>
        <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-lg px-1 text-[13px] font-medium text-muted-foreground hover:text-foreground">
          <Terminal className="size-4" /> Registro ({job.logs.length})
          <ChevronDown className="ml-auto size-4 transition-transform group-data-[state=open]:rotate-180" />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="well mt-3 max-h-64 space-y-1 overflow-y-auto p-4 font-mono text-[12px] leading-relaxed">
            {job.logs.length === 0 && <li className="text-muted-foreground">Nada ainda.</li>}
            {job.logs.map((log) => (
              <li key={log.id} className="flex gap-2.5">
                <span className="shrink-0 text-foreground/45">{new Date(log.createdAt).toLocaleTimeString('pt-BR')}</span>
                <span className={cn('min-w-0 break-words', log.level === 'error' ? 'text-destructive' : log.level === 'warn' ? 'text-warning' : log.level === 'debug' ? 'text-foreground/50' : 'text-foreground/90')}>{log.message}</span>
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>

      <ConfirmDialog
        open={asking} onOpenChange={setAsking} title="Cancelar esta análise?"
        description="Ela para no próximo ponto seguro. As etapas prontas ficam, então tentar depois continua de onde parou."
        confirmLabel="Cancelar análise" cancelLabel="Deixar rodando" destructive loading={cancel.pending} onConfirm={() => void cancel.run()}
      />
    </section>
  );
}

function Step({ step }: { step: JobDto['steps'][number] }) {
  const done = step.status === 'COMPLETED';
  const active = step.status === 'RUNNING';
  const failed = step.status === 'FAILED';
  return (
    <li className="flex min-h-9 items-center gap-3">
      <motion.span
        className={cn('grid size-6 shrink-0 place-items-center rounded-full', done ? 'bg-success text-background' : active ? 'bg-primary/20 text-tint' : failed ? 'bg-destructive/20 text-destructive' : 'bg-foreground/[0.07]')}
        initial={false} animate={done ? { scale: [1.25, 1] } : { scale: 1 }}
      >
        {done ? <Check className="size-3.5" strokeWidth={3} /> : active ? <Loader2 className="size-3.5 animate-spin" /> : failed ? <AlertCircle className="size-3.5" /> : <span className="size-1.5 rounded-full bg-foreground/35" />}
      </motion.span>
      <span className={cn('min-w-0 flex-1 truncate text-[15px]', active ? 'font-medium' : failed ? 'text-destructive' : done ? 'text-muted-foreground' : 'text-foreground/50')} title={step.errorMessage ?? undefined}>
        {stepWord(step)}{step.status === 'SKIPPED' && <span className="text-warning"> · pulado</span>}
      </span>
      {active && step.progress > 0 && <span className="text-[13px] tabular-nums text-muted-foreground">{Math.round(step.progress * 100)}%</span>}
    </li>
  );
}
