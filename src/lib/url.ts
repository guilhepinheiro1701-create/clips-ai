/**
 * URL import safety.
 *
 * A "paste a video URL" feature is a server-side request forgery primitive
 * unless it is constrained: without these checks, a user could make the server
 * fetch `http://169.254.169.254/` (cloud metadata) or `http://localhost:5432`
 * and read the response. So we resolve the hostname and refuse any address that
 * is not publicly routable — before the fetch, and again after redirects.
 */
import 'server-only';
import { lookup } from 'node:dns/promises';
import { AppError } from './errors';

const BLOCKED_HOSTNAMES = new Set(['localhost', 'metadata.google.internal', 'metadata']);

/** Is this IP inside a range that must never be fetched on a user's behalf? */
export function isPrivateAddress(ip: string): boolean {
  // IPv6
  if (ip.includes(':')) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fe80')) return true; // link-local
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique-local
    // IPv4-mapped IPv6, e.g. ::ffff:127.0.0.1
    const mapped = /::ffff:(\d+\.\d+\.\d+\.\d+)/i.exec(lower);
    if (mapped) return isPrivateAddress(mapped[1]);
    return false;
  }

  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return true;
  const [a, b] = parts;

  if (a === 0) return true;                       // "this network"
  if (a === 10) return true;                      // private
  if (a === 127) return true;                     // loopback
  if (a === 169 && b === 254) return true;        // link-local incl. cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true;        // private
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a >= 224) return true;                      // multicast + reserved

  return false;
}

export interface SafeUrl {
  url: URL;
  address: string;
}

/** Throws unless `raw` is an http(s) URL resolving to a public address. */
export async function assertPublicHttpUrl(raw: string): Promise<SafeUrl> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError('validation_error', 'That is not a valid URL.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError('validation_error', 'Only http and https URLs can be imported.');
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost') || hostname.endsWith('.internal')) {
    throw new AppError('validation_error', 'That host cannot be imported from.');
  }

  let address: string;
  try {
    const resolved = await lookup(hostname);
    address = resolved.address;
  } catch {
    throw new AppError('validation_error', `Could not resolve "${url.hostname}".`);
  }

  if (isPrivateAddress(address)) {
    throw new AppError(
      'validation_error',
      'That URL points at a private or internal address, which cannot be imported.',
    );
  }

  return { url, address };
}

/**
 * Fetch a URL, re-validating on every redirect hop.
 * `redirect: 'manual'` is essential: the default would follow a redirect to a
 * private address after our check had already passed.
 */
export async function safeFetch(
  raw: string,
  init: RequestInit & { maxRedirects?: number } = {},
): Promise<Response> {
  const { maxRedirects = 5, ...rest } = init;
  let current = raw;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const { url } = await assertPublicHttpUrl(current);
    const res = await fetch(url, { ...rest, redirect: 'manual' });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      current = new URL(location, url).toString();
      // Drain the redirect body so the socket is released.
      await res.body?.cancel().catch(() => {});
      continue;
    }

    return res;
  }

  throw new AppError('validation_error', 'That URL redirected too many times.');
}

/** Best-effort filename from a URL path. */
export function filenameFromUrl(raw: string, fallback = 'import.mp4'): string {
  try {
    const url = new URL(raw);
    const base = url.pathname.split('/').filter(Boolean).pop();
    if (!base) return fallback;
    const clean = decodeURIComponent(base).split('?')[0].slice(0, 150);
    return /\.[a-z0-9]{2,5}$/i.test(clean) ? clean : `${clean}.mp4`;
  } catch {
    return fallback;
  }
}
