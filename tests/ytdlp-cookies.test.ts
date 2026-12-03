/** YouTube's bot check is not a private video, and the cookies.txt that gets past it. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resetEnvCache } from '@/lib/env';
import { CommandError } from '@/video/process';
import { explain } from '@/video/ytdlp';
import { CookiesFormatError, cookieArgs, cookiesStatus, deleteCookies, parseCookiesTxt, saveCookies } from '@/video/cookies';

const failed = (stderr: string) => new CommandError('yt-dlp exited with code 1', 'yt-dlp', 1, stderr);
const URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

describe('reading why yt-dlp failed', () => {
  it('calls the bot check what it is, not a private video', () => {
    const err = explain(
      failed(
        'WARNING: [youtube] jNQXAC9IVRw: Unable to download webpage: HTTP Error 429: Too Many Requests\n' +
          'ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.',
      ),
      URL,
    );
    expect(err.code).toBe('blocked');
    expect(err.message).toMatch(/refusing this server/);
  });

  it('still knows a private video', () => {
    expect(explain(failed('ERROR: [youtube] abc: Private video. Sign in if you\'ve been granted access to this video'), URL).code).toBe('private');
  });

  it('ignores warnings that mention signing in when the error is something else', () => {
    const err = explain(failed('WARNING: [youtube] some formats need you to sign in\nERROR: [youtube] abc: Video unavailable'), URL);
    expect(err.code).toBe('unavailable_video');
  });
});

const JAR = [
  '# Netscape HTTP Cookie File',
  '.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\tabc',
  '#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1893456000\t__Secure-3PSID\tdef',
  'accounts.google.com\tFALSE\t/\tTRUE\t1893456000\tLSID\tghi',
].join('\n');

describe('cookies.txt', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'cf-cookies-'));
    process.env.YTDLP_COOKIES_FILE = path.join(dir, 'sub', 'cookies.txt');
    resetEnvCache();
  });

  afterEach(async () => {
    delete process.env.YTDLP_COOKIES_FILE;
    resetEnvCache();
    await rm(dir, { recursive: true, force: true });
  });

  it('reads the sites a jar covers and refuses what is not one', () => {
    expect(parseCookiesTxt(JAR)).toEqual(['google.com', 'youtube.com']);
    expect(() => parseCookiesTxt('{"cookies": []}')).toThrow(CookiesFormatError);
    expect(() => parseCookiesTxt('# Netscape HTTP Cookie File\n')).toThrow(/no cookies/);
  });

  it('is passed to yt-dlp only once added, and never readable by others', async () => {
    expect(cookieArgs()).toEqual([]);
    expect(await cookiesStatus()).toMatchObject({ enabled: true, present: false });

    const status = await saveCookies(JAR.split('\n').slice(1).join('\n'));
    expect(status).toMatchObject({ present: true, domains: ['google.com', 'youtube.com'] });
    expect(cookieArgs()).toEqual(['--cookies', process.env.YTDLP_COOKIES_FILE]);
    // yt-dlp wants the header; it is added when the export left it out.
    expect((await readFile(process.env.YTDLP_COOKIES_FILE!, 'utf8')).startsWith('# Netscape HTTP Cookie File\n')).toBe(true);
    if (process.platform !== 'win32') expect((await stat(process.env.YTDLP_COOKIES_FILE!)).mode & 0o077).toBe(0);

    expect(await deleteCookies()).toMatchObject({ present: false });
    expect(cookieArgs()).toEqual([]);
  });

  it('is off when the server has no place for it', async () => {
    delete process.env.YTDLP_COOKIES_FILE;
    resetEnvCache();
    expect(await cookiesStatus()).toMatchObject({ enabled: false });
    expect(cookieArgs()).toEqual([]);
  });
});
