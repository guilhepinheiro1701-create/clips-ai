/**
 * Browser API client.
 *
 * One place that knows how to talk to the API, so every screen gets identical
 * error handling: a failed request always produces an `ApiError` carrying the
 * server's code, message and suggested action — never an unhandled rejection or
 * a silent `undefined`.
 */
import type { ErrorCode } from '@/lib/errors';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: ErrorCode | string,
    readonly status: number,
    readonly action?: string,
    readonly retryable = false,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  /** Abort automatically after this many ms. */
  timeoutMs?: number;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, timeoutMs = 60_000, headers, signal, ...rest } = options;

  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(path, {
      ...rest,
      signal: controller.signal,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (res.status === 204) return undefined as T;

    const text = await res.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { error: { message: text.slice(0, 300) } };
      }
    }

    if (!res.ok) {
      const err = (payload as { error?: { code?: string; message?: string; action?: string; retryable?: boolean; details?: unknown } })?.error;
      throw new ApiError(
        err?.message ?? `Request failed with status ${res.status}.`,
        err?.code ?? 'internal_error',
        res.status,
        err?.action,
        err?.retryable ?? false,
        err?.details,
      );
    }

    return payload as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if ((err as Error).name === 'AbortError') {
      // Distinguish "the caller cancelled" from "we timed out".
      if (signal?.aborted) throw new ApiError('Request cancelled.', 'cancelled', 0);
      throw new ApiError('The request timed out. Check your connection and try again.', 'timeout', 0, undefined, true);
    }
    throw new ApiError(
      'Could not reach the server. Check your connection and try again.',
      'network_error',
      0,
      undefined,
      true,
    );
  } finally {
    if (timer) clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => apiFetch<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiFetch<T>(path, { ...options, method: 'POST', body }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiFetch<T>(path, { ...options, method: 'PATCH', body }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiFetch<T>(path, { ...options, method: 'PUT', body }),
  delete: <T>(path: string, options?: RequestOptions) => apiFetch<T>(path, { ...options, method: 'DELETE' }),
};

/**
 * Upload a file with real progress.
 * `fetch` cannot report upload progress, so this uses XHR — the one place in
 * the app where that trade is worth making.
 */
export function uploadFile(
  path: string,
  file: File,
  options: {
    onProgress?: (fraction: number, loaded: number, total: number) => void;
    signal?: AbortSignal;
  } = {},
): Promise<{ video: { id: string; originalName: string; sizeBytes: number; status: string } }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path, true);
    xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');
    // Header values must be latin-1; encode so non-ASCII filenames survive.
    xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name));
    xhr.setRequestHeader('x-file-type', file.type || 'video/mp4');
    xhr.setRequestHeader('x-file-size', String(file.size));

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        options.onProgress?.(event.loaded / event.total, event.loaded, event.total);
      }
    };

    xhr.onload = () => {
      let payload: unknown = null;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = null;
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        options.onProgress?.(1, file.size, file.size);
        resolve(payload as never);
      } else {
        const err = (payload as { error?: { code?: string; message?: string; action?: string } })?.error;
        reject(
          new ApiError(
            err?.message ?? `Upload failed with status ${xhr.status}.`,
            err?.code ?? 'upload_failed',
            xhr.status,
            err?.action,
          ),
        );
      }
    };

    xhr.onerror = () =>
      reject(new ApiError('The upload failed. Check your connection and try again.', 'upload_failed', 0, undefined, true));
    xhr.ontimeout = () => reject(new ApiError('The upload timed out.', 'upload_failed', 0, undefined, true));
    xhr.onabort = () => reject(new ApiError('Upload cancelled.', 'cancelled', 0));

    options.signal?.addEventListener('abort', () => xhr.abort(), { once: true });

    xhr.send(file);
  });
}

/** Turn any thrown value into copy safe to show a user. */
export function describeError(err: unknown): { title: string; message: string; action?: string } {
  if (err instanceof ApiError) {
    return { title: titleForCode(err.code), message: err.message, action: err.action };
  }
  if (err instanceof Error) {
    return { title: 'Something went wrong', message: err.message };
  }
  return { title: 'Something went wrong', message: String(err) };
}

function titleForCode(code: string): string {
  const map: Record<string, string> = {
    unauthorized: 'Sign in required',
    forbidden: 'No access',
    not_found: 'Not found',
    validation_error: 'Check your input',
    conflict: 'Already in progress',
    rate_limited: 'Slow down',
    upload_failed: 'Upload failed',
    invalid_format: 'Unsupported file',
    file_too_large: 'File too large',
    video_too_long: 'Video too long',
    no_audio: 'No audio track',
    ffmpeg_unavailable: 'ffmpeg unavailable',
    transcription_failed: 'Transcription failed',
    ai_unavailable: 'AI unavailable',
    render_failed: 'Render failed',
    quota_exceeded: 'Plan limit reached',
    network_error: 'Connection problem',
    timeout: 'Request timed out',
  };
  return map[code] ?? 'Something went wrong';
}
