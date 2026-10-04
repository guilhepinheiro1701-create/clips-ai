/**
 * Finding yt-dlp where it actually is.
 *
 * Each case is a way a real install was reported as "not installed": not on
 * the server's PATH but in an installer's folder, only importable as a Python
 * module, or installed while ClipForge was already running.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { ffmpegLocationFor, locateOptions, which, ytDlpCandidates } from '@/video/locate';
import { ytDlpStatus } from '@/video/ytdlp';
import { resetEnvCache } from '@/lib/env';

const posix = process.platform !== 'win32';
let root: string;
const saved = { PATH: process.env.PATH, HOME: process.env.HOME, YTDLP_PATH: process.env.YTDLP_PATH };

function fakeTool(file: string, body: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'clipforge-locate-'));
  // A PATH holding only an empty folder: nothing is found by name.
  mkdirSync(path.join(root, 'empty-path'));
  process.env.PATH = path.join(root, 'empty-path');
  process.env.HOME = path.join(root, 'home');
  process.env.YTDLP_PATH = 'yt-dlp';
  locateOptions.systemFolders = false;
  resetEnvCache();
});

afterEach(() => {
  process.env.PATH = saved.PATH;
  process.env.HOME = saved.HOME;
  if (saved.YTDLP_PATH === undefined) delete process.env.YTDLP_PATH;
  else process.env.YTDLP_PATH = saved.YTDLP_PATH;
  resetEnvCache();
  vi.restoreAllMocks();
  locateOptions.systemFolders = true;
  rmSync(root, { recursive: true, force: true });
});

describe.runIf(posix)('finding yt-dlp off PATH', () => {
  it('finds a pip --user install that is not on PATH', async () => {
    fakeTool(path.join(root, 'home', '.local', 'bin', 'yt-dlp'), 'echo 2026.01.01');
    const status = await ytDlpStatus(true);
    expect(status.version).toBe('2026.01.01');
    expect(status.invocation?.via).toBe('pip / pipx (user)');
  });

  it('runs it as a Python module when no script can be found', async () => {
    fakeTool(
      path.join(root, 'empty-path', 'python3'),
      '[ "$1" = "-m" ] && [ "$2" = "yt_dlp" ] && [ "$3" = "--version" ] && echo 2026.02.02 && exit 0; exit 1',
    );
    const status = await ytDlpStatus(true);
    expect(status.version).toBe('2026.02.02');
    expect(status.invocation?.prefix).toEqual(['-m', 'yt_dlp']);
  });

  it('notices an install made while ClipForge was running, without a restart', async () => {
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(1_000_000);
    expect((await ytDlpStatus(true)).version).toBeNull();

    fakeTool(path.join(root, 'home', '.local', 'bin', 'yt-dlp'), 'echo 2026.03.03');
    // Within the grace period the answer is reused...
    now.mockReturnValue(1_005_000);
    expect((await ytDlpStatus()).version).toBeNull();
    // ...and after it, looked up again. The old code cached "missing" forever.
    now.mockReturnValue(1_020_000);
    expect((await ytDlpStatus()).version).toBe('2026.03.03');
  });

  it('says where it looked when nothing is found', async () => {
    const status = await ytDlpStatus(true);
    expect(status.version).toBeNull();
    expect(status.tried.map((t) => t.via)).toContain('PATH');
  });

  it('tries a path set in YTDLP_PATH first', () => {
    process.env.YTDLP_PATH = '/opt/custom/yt-dlp';
    expect(ytDlpCandidates(process.env.YTDLP_PATH)[0]).toMatchObject({ command: '/opt/custom/yt-dlp', via: 'YTDLP_PATH' });
  });

  const realYtDlp = saved.PATH ? which('yt-dlp', saved.PATH) : null;
  it.runIf(realYtDlp)('finds the real yt-dlp in a standard folder when PATH does not include it', async () => {
    // The case on the machine that reported this: installed, working in a
    // terminal, invisible to a server started with a narrower PATH.
    process.env.HOME = os.homedir();
    locateOptions.systemFolders = true;
    const status = await ytDlpStatus(true);
    expect(status.version).toMatch(/^\d{4}\.\d{2}\.\d{2}/);
  });
});

describe.runIf(posix)('--ffmpeg-location', () => {
  it('turns the bare default name into a real path, which yt-dlp needs', () => {
    fakeTool(path.join(root, 'empty-path', 'ffmpeg'), 'exit 0');
    expect(ffmpegLocationFor('ffmpeg')).toBe(path.join(root, 'empty-path', 'ffmpeg'));
  });

  it('leaves the flag out rather than pass a name yt-dlp will reject', () => {
    expect(ffmpegLocationFor('ffmpeg')).toBeNull();
    expect(ffmpegLocationFor('/nowhere/ffmpeg')).toBeNull();
  });

  const python = saved.PATH ? which('python3', saved.PATH) : null;
  const ffmpeg = saved.PATH ? which('ffmpeg', saved.PATH) : null;
  const hasModule = python && spawnSync(python, ['-c', 'import yt_dlp']).status === 0;
  it.runIf(hasModule && ffmpeg)('matters: given the bare name, real yt-dlp runs without ffmpeg', () => {
    const check = (loc: string | null) =>
      spawnSync(python!, ['-c', `
import yt_dlp
from yt_dlp.postprocessor.ffmpeg import FFmpegPostProcessor
opts = {'quiet': True, 'no_warnings': True}
${loc ? `opts['ffmpeg_location'] = ${JSON.stringify(loc)}` : ''}
print(FFmpegPostProcessor(yt_dlp.YoutubeDL(opts)).available)`], { encoding: 'utf8', env: { ...process.env, PATH: saved.PATH } }).stdout.trim();
    expect(check('ffmpeg')).toBe('False'); // what the app used to pass
    expect(check(ffmpeg)).toBe('True'); // what it passes now
  });
});

describe('on Windows', () => {
  it('looks where winget, pip, scoop and chocolatey put yt-dlp.exe', async () => {
    vi.resetModules();
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const env = { LOCALAPPDATA: process.env.LOCALAPPDATA, APPDATA: process.env.APPDATA, ProgramData: process.env.ProgramData, USERPROFILE: process.env.USERPROFILE };
    process.env.LOCALAPPDATA = 'C:\\Users\\guilh\\AppData\\Local';
    process.env.APPDATA = 'C:\\Users\\guilh\\AppData\\Roaming';
    process.env.ProgramData = 'C:\\ProgramData';
    process.env.HOME = process.env.USERPROFILE = 'C:\\Users\\guilh';
    try {
      const { knownYtDlpLocations } = await import('@/video/locate');
      const files = knownYtDlpLocations().map((l) => l.file);
      expect(files).toContain('C:\\Users\\guilh\\AppData\\Local\\Microsoft\\WinGet\\Links\\yt-dlp.exe');
      expect(files).toContain('C:\\Users\\guilh\\scoop\\shims\\yt-dlp.exe');
      expect(files).toContain('C:\\ProgramData\\chocolatey\\bin\\yt-dlp.exe');
      expect(files).toContain('C:\\Users\\guilh\\Downloads\\yt-dlp.exe');
      expect(files.every((f) => f.endsWith('yt-dlp.exe'))).toBe(true);
    } finally {
      Object.defineProperty(process, 'platform', platform);
      Object.assign(process.env, env);
      for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
      vi.resetModules();
    }
  });
});
