'use client';

/**
 * Honest capability reporting.
 *
 * When a provider is not configured, the app keeps working — but the user is
 * told exactly what is real and what is standing in for it, rather than being
 * shown a fake result silently. Dismissal is remembered per session.
 */
import { useEffect, useState } from 'react';
import { ChevronDown, FlaskConical, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { Capabilities } from '@/types';

const DISMISS_KEY = 'clipforge-demo-banner-dismissed';

export function DemoModeBanner({ capabilities }: { capabilities: Capabilities }) {
  const [dismissed, setDismissed] = useState(true); // hidden until we read storage
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    try {
      setDismissed(sessionStorage.getItem(DISMISS_KEY) === '1');
    } catch {
      setDismissed(false);
    }
  }, []);

  if (!capabilities.demoMode || dismissed) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // Nothing to do — the banner simply reappears next load.
    }
  };

  return (
    <div className="border-b border-warning/25 bg-warning/10">
      <div className="mx-auto flex max-w-7xl items-start gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
        <FlaskConical className="mt-0.5 size-4 shrink-0 text-warning" />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium">Demo mode</span>
            <span className="text-sm text-muted-foreground">
              The full pipeline runs, but some stages use built-in engines instead of external APIs.
            </span>
            <button
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
              aria-expanded={expanded}
            >
              {expanded ? 'Hide' : 'Details'}
              <ChevronDown className={cn('size-3.5 transition-transform', expanded && 'rotate-180')} />
            </button>
          </div>

          {expanded && (
            <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
              {capabilities.reasons.map((reason) => (
                <li key={reason} className="flex gap-2">
                  <span aria-hidden>•</span>
                  <span>{reason}</span>
                </li>
              ))}
              <li className="flex gap-2 pt-1">
                <span aria-hidden>•</span>
                <span>
                  Set the relevant keys in <code className="rounded bg-muted px-1 py-0.5 font-mono">.env</code> and
                  restart to switch to real providers. See the README for the full list.
                </span>
              </li>
            </ul>
          )}
        </div>

        <Button variant="ghost" size="icon-sm" onClick={dismiss} aria-label="Dismiss">
          <X className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
