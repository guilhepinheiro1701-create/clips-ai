'use client';

/**
 * A page inside the app crashed. Without this, Next.js replaces the whole
 * window with "Application error: a client-side exception has occurred" and
 * the only way out is a reload. Here the sidebar stays, the error says what
 * happened, and "Try again" re-renders just this page.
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
        title="This page hit an error"
        message={error.message || 'Something unexpected went wrong while showing this page.'}
        action="Your saved work is safe. Try again, or reload the page if it keeps happening."
        onRetry={reset}
      />
    </div>
  );
}
