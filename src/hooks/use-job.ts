'use client';

/**
 * Live job state.
 *
 * Subscribes to the server-sent stream and falls back to polling if the stream
 * cannot be established (a proxy that buffers SSE, for instance). Either way
 * the state shown is the state in the database — this hook never advances a
 * progress bar on its own.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/client/api';
import type { JobDto } from '@/services/job-dto';

const TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);
const POLL_FALLBACK_MS = 2000;

export interface UseJobResult {
  job: JobDto | null;
  loading: boolean;
  error: string | null;
  /** True while a live SSE connection is open. */
  streaming: boolean;
  refresh: () => Promise<void>;
  cancel: () => Promise<void>;
  retry: () => Promise<void>;
}

export function useJob(jobId: string | null, options: { onComplete?: (job: JobDto) => void } = {}): UseJobResult {
  const [job, setJob] = useState<JobDto | null>(null);
  const [loading, setLoading] = useState(Boolean(jobId));
  const [error, setError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);

  // Keep the callback in a ref so re-renders never tear down the stream.
  const onCompleteRef = useRef(options.onComplete);
  onCompleteRef.current = options.onComplete;
  const completedRef = useRef(false);

  const refresh = useCallback(async () => {
    if (!jobId) return;
    try {
      const data = await api.get<{ job: JobDto }>(`/api/jobs/${jobId}`);
      setJob(data.job);
      setError(null);
      if (TERMINAL.has(data.job.status) && !completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current?.(data.job);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the job.');
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    if (!jobId) {
      setJob(null);
      setLoading(false);
      return;
    }

    completedRef.current = false;
    setLoading(true);

    let source: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    const startPolling = () => {
      if (poll || cancelled) return;
      setStreaming(false);
      void refresh();
      poll = setInterval(() => void refresh(), POLL_FALLBACK_MS);
    };

    const stopPolling = () => {
      if (poll) {
        clearInterval(poll);
        poll = null;
      }
    };

    const handleJob = (next: JobDto) => {
      if (cancelled) return;
      setJob(next);
      setLoading(false);
      setError(null);
      if (TERMINAL.has(next.status) && !completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current?.(next);
      }
    };

    try {
      source = new EventSource(`/api/jobs/${jobId}/stream`);

      source.addEventListener('open', () => {
        if (cancelled) return;
        setStreaming(true);
        stopPolling();
      });

      source.addEventListener('job', (event) => {
        try {
          handleJob(JSON.parse((event as MessageEvent).data) as JobDto);
        } catch {
          // A malformed frame is not worth tearing the stream down for.
        }
      });

      source.addEventListener('done', () => {
        source?.close();
        setStreaming(false);
        // One final read so the terminal state includes the last log lines.
        void refresh();
      });

      source.addEventListener('error', () => {
        // EventSource retries on its own, but if the endpoint is unreachable
        // that retry loop is invisible to the user — poll instead.
        if (source?.readyState === EventSource.CLOSED) {
          setStreaming(false);
          startPolling();
        }
      });
    } catch {
      startPolling();
    }

    // Always fetch once immediately so the UI is never blank while connecting.
    void refresh();

    return () => {
      cancelled = true;
      source?.close();
      stopPolling();
      setStreaming(false);
    };
  }, [jobId, refresh]);

  const cancel = useCallback(async () => {
    if (!jobId) return;
    await api.post(`/api/jobs/${jobId}/cancel`);
    await refresh();
  }, [jobId, refresh]);

  const retry = useCallback(async () => {
    if (!jobId) return;
    completedRef.current = false;
    await api.post(`/api/jobs/${jobId}/retry`);
    await refresh();
  }, [jobId, refresh]);

  return { job, loading, error, streaming, refresh, cancel, retry };
}
