/**
 * The way to Viewx's own API, the one its website uses: oRPC at
 * https://api.viewx.com.br/rpc (POST /rpc/<group>/<procedure> with
 * {"json": input}, answered with {"json": output}), and better-auth at
 * /api/auth for the session cookie.
 *
 * Only the owner's own account is read, with their own login. Nothing here
 * writes to Viewx except signing in, and calls go one at a time with a pause
 * between them so the scraper looks like one person browsing, not a crawler.
 */
import 'server-only';

export const VIEWX_API = 'https://api.viewx.com.br';
export const VIEWX_SITE = 'https://viewx.com.br';
const TIMEOUT_MS = 20_000;
const GAP_MS = 250;

export class ViewxError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ViewxError';
  }
}

/** Viewx no longer accepts the session: sign in again. */
export class ViewxAuthError extends ViewxError {
  constructor(message = 'A sessão da Viewx expirou ou não é válida. Entre de novo.') {
    super(message, 'UNAUTHORIZED', 401);
    this.name = 'ViewxAuthError';
  }
}

const headers = (cookie?: string | null): Record<string, string> => ({
  'content-type': 'application/json',
  accept: 'application/json',
  origin: VIEWX_SITE,
  referer: `${VIEWX_SITE}/`,
  'user-agent': 'ClipForge/1.12 (personal Viewx sync)',
  ...(cookie ? { cookie } : {}),
});

let last = 0;
async function politely<T>(fn: () => Promise<T>): Promise<T> {
  const wait = last + GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  try {
    return await fn();
  } finally {
    last = Date.now();
  }
}

/** Read-only procedures: what the scraper and the MCP's viewx_query may call. */
export function isReadProcedure(path: string): boolean {
  return /^[a-zA-Z]+\.(get|list|count)[A-Za-z]*$/.test(path);
}

/**
 * Call one procedure, e.g. rpc('payments.getMyBalance', {}, cookie).
 * Throws ViewxAuthError on 401 and ViewxError on anything else that failed.
 */
export async function rpc<T = unknown>(path: string, input: unknown = {}, cookie?: string | null): Promise<T> {
  if (!/^[a-zA-Z]+(\.[a-zA-Z]+)+$/.test(path)) throw new ViewxError(`Procedimento inválido: ${path}`, 'BAD_PATH', 400);
  const url = `${VIEWX_API}/rpc/${path.split('.').join('/')}`;
  const res = await politely(() =>
    fetch(url, { method: 'POST', headers: headers(cookie), body: JSON.stringify({ json: input ?? {} }), signal: AbortSignal.timeout(TIMEOUT_MS) }),
  ).catch((err: Error) => {
    throw new ViewxError(`Não consegui falar com a Viewx (${err.message}).`, 'NETWORK', 0);
  });
  const body = await res.text();
  let parsed: { json?: unknown } = {};
  try {
    parsed = body ? JSON.parse(body) : {};
  } catch {
    throw new ViewxError(`A Viewx respondeu algo que não é JSON (${res.status}).`, 'BAD_ANSWER', res.status);
  }
  if (!res.ok) {
    const e = (parsed.json ?? {}) as { code?: string; message?: string };
    if (res.status === 401) throw new ViewxAuthError();
    throw new ViewxError(e.message ?? `Erro ${res.status} em ${path}.`, e.code ?? 'ERROR', res.status);
  }
  return parsed.json as T;
}

/** "name=value; name2=value2" from a response's Set-Cookie headers. */
export function cookieHeaderFrom(setCookies: string[]): string {
  return setCookies
    .map((c) => c.split(';')[0]!.trim())
    .filter((pair) => pair.includes('=') && !pair.endsWith('='))
    .join('; ');
}

/**
 * Sign in with e-mail and password and return the session cookie. The
 * password is sent only to Viewx and is not kept by this function.
 */
export async function signIn(email: string, password: string): Promise<string> {
  const res = await politely(() =>
    fetch(`${VIEWX_API}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ email, password, rememberMe: true }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }),
  ).catch((err: Error) => {
    throw new ViewxError(`Não consegui falar com a Viewx (${err.message}).`, 'NETWORK', 0);
  });
  if (res.status === 401 || res.status === 400 || res.status === 403) {
    const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
    throw new ViewxError(body.message ?? 'A Viewx recusou o e-mail ou a senha.', body.code ?? 'INVALID_LOGIN', res.status);
  }
  if (!res.ok) throw new ViewxError(`A Viewx respondeu ${res.status} ao entrar.`, 'LOGIN_FAILED', res.status);
  const cookie = cookieHeaderFrom(res.headers.getSetCookie?.() ?? []);
  if (!cookie) throw new ViewxError('A Viewx não devolveu uma sessão. Use o cookie do navegador.', 'NO_SESSION', res.status);
  return cookie;
}

/**
 * Accept what the owner pasted from the browser: a whole Cookie header, or
 * just the session token (which then becomes the secure session cookie).
 */
export function cookieFromPaste(paste: string): string {
  const v = paste.trim().replace(/^cookie:\s*/i, '');
  if (v.includes('=')) return v;
  return `__Secure-viral.session_token=${v}`;
}
