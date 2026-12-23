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
import { Alert } from '@/components/ui/alert';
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
    <Alert variant="warning" className="mb-6 sm:[&>svg]:top-[22px]">
      <FlaskConical />
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium">Modo demonstração</span>
            <span className="text-sm text-muted-foreground">
              Tudo funciona, mas algumas etapas usam os motores embutidos em vez de serviços de IA.
            </span>
            <button
              onClick={() => setExpanded((v) => !v)}
              className="-my-2 inline-flex min-h-9 items-center gap-1 text-sm font-medium text-tint hover:underline"
              aria-expanded={expanded}
            >
              {expanded ? 'Fechar' : 'Detalhes'}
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
                  Preencha as chaves em <code className="rounded-sm bg-muted px-1 py-0.5 font-mono">.env</code> e
                  reinicie para usar os serviços reais. A lista completa está no README.
                </span>
              </li>
            </ul>
          )}
        </div>

        <Button variant="ghost" size="icon-sm" onClick={dismiss} aria-label="Dispensar">
          <X className="size-3.5" />
        </Button>
      </div>
    </Alert>
  );
}
