/**
 * Finding external tools the way a person would, not only the way a
 * freshly started process happens to see them.
 *
 * "yt-dlp is not installed" was being reported on machines where it plainly
 * was, for reasons that all come down to PATH:
 *
 *   - `pip install yt-dlp` puts yt-dlp.exe in Python's Scripts folder, which is
 *     often not on PATH at all — pip prints a warning saying so, which nobody
 *     reads.
 *   - `winget install` adds it to PATH for terminals opened *afterwards*. A
 *     ClipForge already running keeps the PATH it started with.
 *   - The answer was cached for the life of the process, so installing it
 *     while ClipForge ran changed nothing until a restart.
 *
 * So: try PATH, then the folders the common installers actually use, then
 * Python's `-m yt_dlp`, which works whenever pip installed the package at all.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Invocation {
  /** The executable to spawn. */
  command: string;
  /** Arguments that go before the tool's own, e.g. `-m yt_dlp` for Python. */
  prefix: string[];
  /** Where this candidate came from, for the error message and the settings page. */
  via: string;
}

const isWindows = process.platform === 'win32';
// Windows rules on Windows, whatever machine the code is being tested on.
const P = isWindows ? path.win32 : path.posix;

/** Is this an existing regular file? */
function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Subdirectories of `dir` whose name matches, newest-sorting last. */
function subdirs(dir: string, match: RegExp): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => match.test(name))
      .sort()
      .map((name) => P.join(dir, name));
  } catch {
    return [];
  }
}

/**
 * Look a command up on PATH, the way the shell would, honouring PATHEXT on
 * Windows. Returns an absolute path, or null.
 */
export function which(command: string, envPath = process.env.PATH ?? process.env.Path ?? ''): string | null {
  if (command.includes('/') || command.includes('\\')) return isFile(command) ? P.resolve(command) : null;
  const exts = isWindows
    ? ['', ...(process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)]
    : [''];
  for (const dir of envPath.split(P.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = P.join(dir, command + ext);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Tests switch off the machine-wide folders (/usr/local/bin and the like),
 * which would otherwise find whatever is installed on the machine running them.
 */
export const locateOptions = { systemFolders: true };

/** Folders where installers put yt-dlp without it necessarily being on PATH. */
export function knownYtDlpLocations(): Array<{ file: string; via: string }> {
  const home = os.homedir();
  const out: Array<{ file: string; via: string }> = [];
  const add = (file: string, via: string) => out.push({ file, via });

  if (isWindows) {
    const local = process.env.LOCALAPPDATA ?? P.join(home, 'AppData', 'Local');
    const roaming = process.env.APPDATA ?? P.join(home, 'AppData', 'Roaming');
    const programData = process.env.ProgramData ?? 'C:\\ProgramData';

    add(P.join(local, 'Microsoft', 'WinGet', 'Links', 'yt-dlp.exe'), 'winget');
    for (const dir of subdirs(P.join(local, 'Microsoft', 'WinGet', 'Packages'), /^yt-dlp\.yt-dlp/i)) {
      add(P.join(dir, 'yt-dlp.exe'), 'winget');
    }
    // pip --user, pip into a python.org install, and the Microsoft Store Python.
    for (const dir of subdirs(P.join(roaming, 'Python'), /^Python3/i)) add(P.join(dir, 'Scripts', 'yt-dlp.exe'), 'pip (user)');
    for (const dir of subdirs(P.join(local, 'Programs', 'Python'), /^Python3/i)) add(P.join(dir, 'Scripts', 'yt-dlp.exe'), 'pip');
    for (const pkg of subdirs(P.join(local, 'Packages'), /^PythonSoftwareFoundation\.Python\.3/i)) {
      for (const dir of subdirs(P.join(pkg, 'LocalCache', 'local-packages'), /^Python3/i)) {
        add(P.join(dir, 'Scripts', 'yt-dlp.exe'), 'pip (Microsoft Store Python)');
      }
    }
    add(P.join(home, 'scoop', 'shims', 'yt-dlp.exe'), 'scoop');
    if (locateOptions.systemFolders) add(P.join(programData, 'chocolatey', 'bin', 'yt-dlp.exe'), 'chocolatey');
    add(P.join(home, 'Downloads', 'yt-dlp.exe'), 'Downloads folder');
  } else {
    add(P.join(home, '.local', 'bin', 'yt-dlp'), 'pip / pipx (user)');
    if (locateOptions.systemFolders) {
      add('/opt/homebrew/bin/yt-dlp', 'Homebrew');
      add('/usr/local/bin/yt-dlp', '/usr/local/bin');
      add('/usr/bin/yt-dlp', '/usr/bin');
      add('/snap/bin/yt-dlp', 'snap');
    }
    for (const dir of subdirs(P.join(home, 'Library', 'Python'), /^3\./)) add(P.join(dir, 'bin', 'yt-dlp'), 'pip (user)');
  }
  // A copy dropped next to ClipForge itself.
  add(P.join(process.cwd(), 'bin', isWindows ? 'yt-dlp.exe' : 'yt-dlp'), 'ClipForge bin folder');
  return out;
}

/**
 * Every way yt-dlp might be runnable here, most specific first, without
 * duplicates. `configured` is YTDLP_PATH; a value someone set on purpose is
 * always tried first.
 */
export function ytDlpCandidates(configured: string): Invocation[] {
  const seen = new Set<string>();
  const out: Invocation[] = [];
  const push = (inv: Invocation) => {
    const key = `${inv.command.toLowerCase()} ${inv.prefix.join(' ')}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(inv);
  };

  if (configured && configured !== 'yt-dlp') push({ command: configured, prefix: [], via: 'YTDLP_PATH' });

  const onPath = which('yt-dlp');
  if (onPath) push({ command: onPath, prefix: [], via: 'PATH' });

  for (const { file, via } of knownYtDlpLocations()) {
    if (existsSync(file)) push({ command: file, prefix: [], via });
  }

  // Installed as a Python package whose script folder is nowhere to be found:
  // the module still runs.
  for (const python of isWindows ? ['py', 'python', 'python3'] : ['python3', 'python']) {
    const exe = which(python);
    if (exe) push({ command: exe, prefix: ['-m', 'yt_dlp'], via: `${python} -m yt_dlp` });
  }

  // Last resort: let the OS resolve the bare name, as before.
  push({ command: 'yt-dlp', prefix: [], via: 'PATH' });
  return out;
}

/**
 * The value to hand yt-dlp's --ffmpeg-location, or null to leave it out.
 *
 * yt-dlp reads that flag as a filesystem path. Given the bare name `ffmpeg` —
 * this app's default — it logs "ffmpeg-location ffmpeg does not exist!
 * Continuing without ffmpeg", and every download that needs video and audio
 * merged then fails. A bare name is resolved on PATH first; if that finds
 * nothing, the flag is left out and yt-dlp searches for itself.
 */
export function ffmpegLocationFor(configured: string): string | null {
  if (!configured) return null;
  if (configured.includes('/') || configured.includes('\\')) return existsSync(configured) ? configured : null;
  return which(configured);
}
