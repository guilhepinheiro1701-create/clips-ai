/**
 * The way to Viewx's own API, the one its website uses: oRPC at
 * https://api.viewx.com.br/rpc (POST /rpc/<group>/<procedure> with
 * {"json": input}, answered with {"json": output}), and better-auth at
 * /api/auth for the session cookie.
 *
 * Only the owner's own account is read, with their own login. Nothing here
 * writes to Viewx except signing in (an e-mailed one-time code), and calls go one at a time with a pause
 * between them so the scraper looks like one person browsing, not a crawler.
 */
import "server-only";

export const VIEWX_API = "https://api.viewx.com.br";
export const VIEWX_SITE = "https://viewx.com.br";
const TIMEOUT_MS = 20_000;
const GAP_MS = 250;

export class ViewxError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ViewxError";
  }
}

/** Viewx no longer accepts the session: sign in again. */
export class ViewxAuthError extends ViewxError {
  constructor(
    message = "The Viewx session expired or is not valid. Sign in again.",
  ) {
    super(message, "UNAUTHORIZED", 401);
    this.name = "ViewxAuthError";
  }
}

const headers = (cookie?: string | null): Record<string, string> => ({
  "content-type": "application/json",
  accept: "application/json",
  origin: VIEWX_SITE,
  referer: `${VIEWX_SITE}/`,
  "user-agent": "ClipForge/1.12 (personal Viewx sync)",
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
export async function rpc<T = unknown>(
  path: string,
  input: unknown = {},
  cookie?: string | null,
): Promise<T> {
  if (!/^[a-zA-Z]+(\.[a-zA-Z]+)+$/.test(path))
    throw new ViewxError(`Not a Viewx procedure: ${path}`, "BAD_PATH", 400);
  const url = `${VIEWX_API}/rpc/${path.split(".").join("/")}`;
  const res = await politely(() =>
    fetch(url, {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({ json: input ?? {} }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }),
  ).catch((err: Error) => {
    throw new ViewxError(`Can't reach Viewx (${err.message}).`, "NETWORK", 0);
  });
  const body = await res.text();
  let parsed: { json?: unknown } = {};
  try {
    parsed = body ? JSON.parse(body) : {};
  } catch {
    throw new ViewxError(
      `Viewx answered something that isn't JSON (${res.status}).`,
      "BAD_ANSWER",
      res.status,
    );
  }
  if (!res.ok) {
    const e = (parsed.json ?? {}) as { code?: string; message?: string };
    if (res.status === 401) throw new ViewxAuthError();
    throw new ViewxError(
      e.message ?? `Error ${res.status} on ${path}.`,
      e.code ?? "ERROR",
      res.status,
    );
  }
  return parsed.json as T;
}

/** "name=value; name2=value2" from a response's Set-Cookie headers. */
export function cookieHeaderFrom(setCookies: string[]): string {
  return setCookies
    .map((c) => c.split(";")[0]!.trim())
    .filter((pair) => pair.includes("=") && !pair.endsWith("="))
    .join("; ");
}

async function auth(
  path: string,
  init: { method: "GET" | "POST"; body?: unknown; cookie?: string | null },
): Promise<Response> {
  return politely(() =>
    fetch(`${VIEWX_API}/api/auth/${path}`, {
      method: init.method,
      headers: headers(init.cookie),
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }),
  ).catch((err: Error) => {
    throw new ViewxError(`Can't reach Viewx (${err.message}).`, "NETWORK", 0);
  });
}

async function refused(res: Response, fallback: string): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as {
    message?: string;
    code?: string;
  };
  throw new ViewxError(
    body.message ?? fallback,
    body.code ?? "LOGIN_FAILED",
    res.status,
  );
}

/**
 * Viewx has no passwords: it signs in with a one-time code sent to the
 * account's e-mail (better-auth's email-OTP plugin), as its own site does.
 * This asks Viewx to send that code.
 */
export async function sendSignInCode(email: string): Promise<void> {
  const res = await auth("email-otp/send-verification-otp", {
    method: "POST",
    body: { email, type: "sign-in" },
  });
  if (!res.ok)
    await refused(res, `Viewx answered ${res.status} when asked for a code.`);
}

/** Sign in with the e-mailed code and return the session cookie. */
export async function signInWithCode(
  email: string,
  otp: string,
): Promise<string> {
  const res = await auth("sign-in/email-otp", {
    method: "POST",
    body: { email, otp },
  });
  if (!res.ok)
    await refused(
      res,
      res.status === 400 || res.status === 401
        ? "Viewx did not accept that code."
        : `Viewx answered ${res.status} to the sign-in.`,
    );
  const cookie = cookieHeaderFrom(res.headers.getSetCookie?.() ?? []);
  if (!cookie)
    throw new ViewxError(
      "Viewx gave no session back. Paste the browser cookie instead.",
      "NO_SESSION",
      res.status,
    );
  return cookie;
}

/** Merge renewed cookies into a Cookie header, keeping the ones not renewed. */
export function mergeCookies(cookie: string, renewed: string): string {
  const jar = new Map<string, string>();
  for (const part of [...cookie.split(";"), ...renewed.split(";")]) {
    const pair = part.trim();
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
}

/**
 * Ask Viewx for the current session, which also pushes its expiry forward
 * (better-auth renews a session that is used). Returns the cookie to keep,
 * with any renewed values, or null when Viewx no longer knows the session.
 */
export async function refreshSession(cookie: string): Promise<string | null> {
  const res = await auth("get-session", { method: "GET", cookie });
  if (res.status === 401) return null;
  if (!res.ok) return cookie;
  const body = (await res.json().catch(() => null)) as {
    session?: unknown;
  } | null;
  if (!body?.session) return null;
  const renewed = cookieHeaderFrom(res.headers.getSetCookie?.() ?? []);
  return renewed ? mergeCookies(cookie, renewed) : cookie;
}

/**
 * Accept what the owner pasted from the browser: a whole Cookie header, or
 * just the session token (which then becomes the secure session cookie).
 */
export function cookieFromPaste(paste: string): string {
  const v = paste.trim().replace(/^cookie:\s*/i, "");
  if (v.includes("=")) return v;
  return `__Secure-viral.session_token=${v}`;
}
