'use client';

/**
 * Run an async action from a button without the usual bugs:
 *   - double clicks cannot start it twice
 *   - a component unmounting mid-flight cannot set state on a dead component
 *   - errors always land somewhere visible
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { describeError } from '@/lib/client/api';

export interface UseAsyncOptions {
  successMessage?: string | ((result: unknown) => string);
  /** Set false to handle the error yourself. */
  toastOnError?: boolean;
  onSuccess?: (result: unknown) => void;
  onError?: (err: unknown) => void;
}

export function useAsync<TArgs extends unknown[], TResult>(
  fn: (...args: TArgs) => Promise<TResult>,
  options: UseAsyncOptions = {},
) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const inFlight = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const fnRef = useRef(fn);
  fnRef.current = fn;

  const run = useCallback(async (...args: TArgs): Promise<TResult | undefined> => {
    // The guard is a ref, not state: state updates are async, so two clicks in
    // the same tick would both see `pending === false`.
    if (inFlight.current) return undefined;
    inFlight.current = true;
    if (mounted.current) {
      setPending(true);
      setError(null);
    }

    try {
      const result = await fnRef.current(...args);
      const opts = optionsRef.current;

      if (opts.successMessage) {
        toast.success(
          typeof opts.successMessage === 'function' ? opts.successMessage(result) : opts.successMessage,
        );
      }
      opts.onSuccess?.(result);
      return result;
    } catch (err) {
      const opts = optionsRef.current;
      const described = describeError(err);

      if (mounted.current) setError(described.message);
      if (opts.toastOnError !== false) {
        toast.error(described.title, {
          description: described.action ? `${described.message} ${described.action}` : described.message,
        });
      }
      opts.onError?.(err);
      return undefined;
    } finally {
      inFlight.current = false;
      if (mounted.current) setPending(false);
    }
  }, []);

  return { run, pending, error, setError };
}
