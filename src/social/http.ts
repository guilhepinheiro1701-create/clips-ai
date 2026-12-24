/**
 * The one way connectors talk to a platform.
 *
 * Errors carry the platform's own message, never the request URL or headers:
 * those hold access tokens (Graph API takes them in the query string), and
 * an error message ends up in the database, the UI and the logs.
 */
import { open } from 'node:fs/promises';

export class PlatformError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The token is no longer accepted: the account has to be connected again. */
    readonly authFailed = false,
  ) {
    super(message);
    this.name = 'PlatformError';
  }
}

/** Pull a readable message out of the error shapes Google, TikTok and Meta use. */
export function platformMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  // Meta's upload host answers { success: true, message: "Upload Successful." }.
  if (b.success === true) return null;
  const err = b.error;
  if (typeof err === 'string') return [err, b.error_description].filter(Boolean).join(': ');
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    // TikTok answers every call with error: { code: "ok" } on success.
    if (e.code === 'ok') return null;
    const msg = e.error_user_msg || e.message || e.code;
    if (!msg) return null;
    // TikTok's messages are generic ("review our integration guidelines"); its code names the cause.
    return typeof e.code === 'string' && e.code !== msg ? `${msg} (${e.code})` : String(msg);
  }
  // Meta's upload host (rupload) wraps its reason in debug_info, sometimes as a JSON string.
  const debug = b.debug_info as Record<string, unknown> | undefined;
  if (debug && typeof debug === 'object') {
    let inner: unknown = debug.message;
    if (typeof inner === 'string') {
      try {
        inner = JSON.parse(inner);
      } catch {
        // plain text reason
      }
    }
    const nested = inner && typeof inner === 'object' ? platformMessage(inner) : null;
    const reason = nested ?? (typeof inner === 'string' ? inner : null);
    return [debug.type, reason].filter(Boolean).join(': ') || 'upload rejected';
  }
  if (typeof b.error_description === 'string') return b.error_description;
  if (typeof b.message === 'string') return b.message;
  return null;
}

/** Google invalid_grant, TikTok access_token_invalid, Meta error code 190. */
function authError(body: unknown): boolean {
  const b = (body ?? {}) as { error?: unknown };
  if (b.error === 'invalid_grant') return true;
  const e = (b.error ?? {}) as { code?: unknown };
  return e.code === 'access_token_invalid' || e.code === 190;
}

export interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  /** JSON body (sets content-type). */
  json?: unknown;
  /** Form body (application/x-www-form-urlencoded). */
  form?: Record<string, string>;
  body?: Buffer;
}

export async function request<T = Record<string, unknown>>(url: string, o: RequestOptions = {}): Promise<{ data: T; headers: Headers }> {
  const headers: Record<string, string> = { ...o.headers };
  let body: BodyInit | undefined;
  if (o.json !== undefined) {
    headers['content-type'] = 'application/json; charset=UTF-8';
    body = JSON.stringify(o.json);
  } else if (o.form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(o.form).toString();
  } else if (o.body) {
    body = new Uint8Array(o.body.buffer, o.body.byteOffset, o.body.byteLength);
  }
  let res: Response;
  try {
    res = await fetch(url, { method: o.method ?? (body ? 'POST' : 'GET'), headers, body });
  } catch (err) {
    throw new PlatformError(`Could not reach ${new URL(url).host}: ${(err as Error).message}`, 0);
  }
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text.slice(0, 300) };
  }
  const message = platformMessage(data);
  if (!res.ok || message) {
    throw new PlatformError(
      `${new URL(url).host}: ${message ?? `HTTP ${res.status}`}`,
      res.status,
      res.status === 401 || authError(data),
    );
  }
  return { data: data as T, headers: res.headers };
}

/** Bytes [start, end) of a file, for chunked uploads. */
export async function readRange(path: string, start: number, end: number): Promise<Buffer> {
  const handle = await open(path, 'r');
  try {
    const buf = Buffer.alloc(end - start);
    let read = 0;
    while (read < buf.length) {
      const { bytesRead } = await handle.read(buf, read, buf.length - read, start + read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    return read === buf.length ? buf : buf.subarray(0, read);
  } finally {
    await handle.close();
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
