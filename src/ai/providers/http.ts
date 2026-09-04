/**
 * Shared HTTP helper for provider adapters: timeouts, bounded retries with
 * exponential backoff, and errors that carry enough context to show the user.
 */
import { ProviderError } from './types';
import { sleep } from '@/lib/utils';

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

export interface FetchOptions extends RequestInit {
  timeoutMs?: number;
  maxAttempts?: number;
}

export async function fetchJsonWithRetry<T>(
  url: string,
  init: FetchOptions,
  providerId: string,
): Promise<T> {
  const { timeoutMs = 120_000, maxAttempts = 3, ...rest } = init;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    // Honour a caller-supplied signal alongside our own timeout.
    const external = rest.signal;
    const onAbort = () => controller.abort();
    if (external) {
      if (external.aborted) controller.abort();
      else external.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const res = await fetch(url, { ...rest, signal: controller.signal });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const retryable = RETRYABLE_STATUS.has(res.status);
        const err = new ProviderError(
          `${providerId} returned ${res.status}: ${text.slice(0, 300) || res.statusText}`,
          providerId,
          `http_${res.status}`,
          retryable,
        );
        if (!retryable || attempt === maxAttempts) throw err;
        lastError = err;
      } else {
        return (await res.json()) as T;
      }
    } catch (err) {
      if (err instanceof ProviderError && !err.retryable) throw err;
      if (external?.aborted) {
        throw new ProviderError('Request cancelled', providerId, 'cancelled', false);
      }
      lastError = err;
      if (attempt === maxAttempts) break;
    } finally {
      clearTimeout(timer);
      if (external) external.removeEventListener('abort', onAbort);
    }

    await sleep(Math.min(8000, 2 ** attempt * 500));
  }

  const message = lastError instanceof Error ? lastError.message : String(lastError);
  throw new ProviderError(`${providerId} request failed: ${message}`, providerId, 'network_error', true);
}
