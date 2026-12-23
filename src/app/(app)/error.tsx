'use client';

/**
 * A page inside the app crashed. Without this, Next.js replaces the whole
 * window with "Application error: a client-side exception has occurred" and
 * the only way out is a reload. Here the sidebar stays, the error says what
 * happened, and the retry button re-renders just this page.
 */
import { useEffect } from 'react';
import { ErrorState } from '@/components/common/error-state';

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[page error]', error);
  }, [error]);

  return (
    <div className="mx-auto max-w-xl py-16">
      <ErrorState
        title="Esta página deu erro"
        message={(!error.digest && error.message) || 'Algo inesperado aconteceu ao abrir esta página.'}
        action="O que você salvou está seguro. Tente de novo, ou recarregue a página se continuar."
        onRetry={reset}
      />
    </div>
  );
}
