'use client';

import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Gem } from '@/components/glass';
import { cn } from '@/lib/utils';

/**
 * The one place an error is shown to a user.
 * It always states what happened and what to do next — never "Loading…"
 * forever, and never a bare stack trace.
 */
export function ErrorState({
  title = 'Sem resposta',
  message,
  action,
  onRetry,
  className,
}: {
  title?: string;
  message: string;
  action?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center glass px-6 py-12 text-center',
        className,
      )}
    >
      <Gem icon={AlertCircle} size={64} hue={22} />
      <h3 className="mt-5 text-[22px] font-semibold leading-7">{title}</h3>
      <p className="mt-1.5 max-w-md text-[15px] leading-[22px] text-muted-foreground">{message}</p>
      {action && <p className="mt-1 max-w-md text-sm text-muted-foreground">{action}</p>}
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-5" onClick={onRetry}>
          <RefreshCw className="size-3.5" />
          Tentar de novo
        </Button>
      )}
    </div>
  );
}

/** Inline variant for use inside a card or panel. */
export function InlineError({ message, className }: { message: string; className?: string }) {
  return (
    <p
      role="alert"
      className={cn(
        'flex items-start gap-2 rounded-xl bg-destructive/10 px-4 py-3 text-[15px] leading-[21px] text-destructive',
        className,
      )}
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </p>
  );
}
