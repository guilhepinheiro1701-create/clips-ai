/**
 * A cookies.txt for yt-dlp, set in Settings.
 *
 * YouTube asks some home connections to "confirm you're not a bot" before it
 * hands over even a public video, and the only way past that is to send the
 * cookies of a browser signed in to YouTube. The file lives at
 * YTDLP_COOKIES_FILE on the server, readable only by the app, and is never
 * sent back to a browser: Settings shows only whether it is there and what
 * sites it covers.
 */
import { chmod, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { env } from '@/lib/env';

/** 1 MB: a browser's whole cookie jar is far smaller. */
export const MAX_COOKIES_BYTES = 1024 * 1024;

export interface CookiesStatus {
  /** YTDLP_COOKIES_FILE is set, so cookies can be added. */
  enabled: boolean;
  present: boolean;
  updatedAt: string | null;
  /** The sites the file has cookies for, e.g. ["youtube.com", "google.com"]. */
  domains: string[];
}

export class CookiesFormatError extends Error {}

/**
 * The domains of a Netscape cookies.txt, or an error saying why it is not
 * one. Each cookie is a line of 7 tab-separated fields; `#` lines are
 * comments, except `#HttpOnly_`, which prefixes a real cookie.
 */
export function parseCookiesTxt(text: string): string[] {
  if (Buffer.byteLength(text) > MAX_COOKIES_BYTES) throw new CookiesFormatError('The file is larger than 1 MB.');
  const domains = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.startsWith('#HttpOnly_') ? raw.slice('#HttpOnly_'.length) : raw;
    if (!line.trim() || line.startsWith('#')) continue;
    const fields = line.split('\t');
    if (fields.length !== 7) {
      throw new CookiesFormatError('This is not a cookies.txt: each cookie must be one line of 7 tab-separated fields.');
    }
    domains.add(fields[0].replace(/^\./, '').toLowerCase());
  }
  if (!domains.size) throw new CookiesFormatError('The file has no cookies in it.');
  // "www.youtube.com" and ".youtube.com" are the same site to a reader.
  return [...new Set([...domains].map((d) => d.split('.').slice(-2).join('.')))].sort();
}

export async function cookiesStatus(): Promise<CookiesStatus> {
  const file = env.YTDLP_COOKIES_FILE;
  if (!file) return { enabled: false, present: false, updatedAt: null, domains: [] };
  try {
    const [info, text] = await Promise.all([stat(file), readFile(file, 'utf8')]);
    let domains: string[] = [];
    try {
      domains = parseCookiesTxt(text);
    } catch {
      // yt-dlp rewrote it in a way this reader does not follow: still there.
    }
    return { enabled: true, present: true, updatedAt: info.mtime.toISOString(), domains };
  } catch {
    return { enabled: true, present: false, updatedAt: null, domains: [] };
  }
}

export async function saveCookies(text: string): Promise<CookiesStatus> {
  const file = env.YTDLP_COOKIES_FILE;
  if (!file) throw new Error('YTDLP_COOKIES_FILE is not set.');
  parseCookiesTxt(text);
  await mkdir(path.dirname(file), { recursive: true });
  // yt-dlp needs the header line to read it as a cookie jar.
  const body = text.startsWith('# Netscape HTTP Cookie File') || text.startsWith('# HTTP Cookie File') ? text : `# Netscape HTTP Cookie File\n${text}`;
  await writeFile(file, body, { mode: 0o600 });
  await chmod(file, 0o600).catch(() => {});
  return cookiesStatus();
}

export async function deleteCookies(): Promise<CookiesStatus> {
  if (env.YTDLP_COOKIES_FILE) await rm(env.YTDLP_COOKIES_FILE, { force: true });
  return cookiesStatus();
}

/** `--cookies <file>` when one has been added, for every yt-dlp run. */
export function cookieArgs(): string[] {
  const file = env.YTDLP_COOKIES_FILE;
  return file && existsSync(file) ? ['--cookies', file] : [];
}
