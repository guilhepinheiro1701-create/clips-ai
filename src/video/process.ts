/**
 * Child-process helpers.
 *
 * Every external binary invocation in the app funnels through here so that
 * timeouts, cancellation and stderr capture behave identically everywhere.
 * Arguments are always passed as an array — never interpolated into a shell —
 * which is what keeps a malicious filename from becoming a command injection.
 */
import os from 'node:os';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export class CommandError extends Error {
  constructor(
    message: string,
    readonly command: string,
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(message);
    this.name = 'CommandError';
  }
}

export class CommandCancelledError extends Error {
  constructor(readonly command: string) {
    super(`${command} was cancelled`);
    this.name = 'CommandCancelledError';
  }
}

export interface RunOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Called for every stderr chunk — used for ffmpeg progress parsing. */
  onStderr?: (chunk: string) => void;
  onStdout?: (chunk: string) => void;
  /** Keep at most this many bytes of stderr for the error message. */
  stderrLimit?: number;
  cwd?: string;
  /** Variables added to the inherited environment, e.g. to hide a GPU. */
  env?: Record<string, string>;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export function runCommand(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  const { signal, timeoutMs = 30 * 60 * 1000, onStderr, onStdout, stderrLimit = 64 * 1024, cwd, env } = options;

  return new Promise<RunResult>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new CommandCancelledError(command));
      return;
    }

    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(command, args, { cwd, windowsHide: true, ...(env ? { env: { ...process.env, ...env } } : {}) });
      lowerPriority(child.pid);
    } catch (err) {
      reject(new CommandError(`Failed to start ${command}: ${(err as Error).message}`, command, null, ''));
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    let cancelled = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    const kill = () => {
      if (child.exitCode === null && !child.killed) {
        child.kill('SIGTERM');
        // ffmpeg occasionally ignores SIGTERM mid-write; escalate. Not
        // `child.killed`: Node sets it once SIGTERM is sent, so checking it
        // here meant SIGKILL never went out.
        setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        }, 5000).unref?.();
      }
    };

    const onAbort = () => {
      cancelled = true;
      kill();
    };

    const timer = setTimeout(() => {
      cancelled = true;
      kill();
      if (!settled) {
        settled = true;
        cleanup();
        reject(new CommandError(`${command} timed out after ${timeoutMs}ms`, command, null, stderr));
      }
    }, timeoutMs);
    timer.unref?.();

    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      onStdout?.(chunk);
    });

    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      if (stderr.length > stderrLimit) stderr = stderr.slice(-stderrLimit);
      onStderr?.(chunk);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      const hint =
        (err as NodeJS.ErrnoException).code === 'ENOENT'
          ? `${command} was not found on PATH. Install it or set the corresponding *_PATH environment variable.`
          : err.message;
      reject(new CommandError(hint, command, null, stderr));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (cancelled) {
        reject(new CommandCancelledError(command));
        return;
      }
      if (code === 0) {
        resolve({ stdout, stderr, exitCode: 0 });
      } else {
        const tail = stderr.trim().split('\n').slice(-8).join('\n');
        reject(new CommandError(`${command} exited with code ${code}: ${tail}`, command, code, stderr));
      }
    });
  });
}

/** Is a binary present and runnable? Used by the capability probe. */
export async function commandExists(
  command: string,
  versionArgs: string | string[] = '-version',
  timeoutMs = 10_000,
): Promise<string | null> {
  try {
    const args = Array.isArray(versionArgs) ? versionArgs : [versionArgs];
    const { stdout, stderr } = await runCommand(command, args, { timeoutMs });
    const out = (stdout || stderr).split('\n')[0]?.trim();
    return out || 'available';
  } catch {
    return null;
  }
}

/**
 * Same as `runCommand`, but stdout is collected as binary.
 * Needed for raw-video pipes, where a utf8 decode would corrupt every frame.
 */
export function runCommandBinary(
  command: string,
  args: string[],
  options: RunOptions & {
    maxStdoutBytes?: number;
    /**
     * Take stdout as it arrives instead of collecting it. For outputs too big
     * to hold — hours of PCM — that are reduced on the fly. `stdout` then
     * comes back empty and no size limit applies.
     */
    onStdoutData?: (chunk: Buffer) => void;
  } = {},
): Promise<{ stdout: Buffer; stderr: string }> {
  const { signal, timeoutMs = 30 * 60 * 1000, onStderr, maxStdoutBytes = 256 * 1024 * 1024, cwd, onStdoutData } = options;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new CommandCancelledError(command));
      return;
    }

    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(command, args, { cwd, windowsHide: true });
      lowerPriority(child.pid);
    } catch (err) {
      reject(new CommandError(`Failed to start ${command}: ${(err as Error).message}`, command, null, ''));
      return;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    let stderr = '';
    let settled = false;
    let cancelled = false;
    let overflow = false;

    const kill = () => {
      if (child.exitCode === null && !child.killed) child.kill('SIGKILL');
    };
    const onAbort = () => { cancelled = true; kill(); };
    const timer = setTimeout(() => { cancelled = true; kill(); }, timeoutMs);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    child.stdout.on('data', (chunk: Buffer) => {
      if (onStdoutData) {
        total += chunk.length;
        onStdoutData(chunk);
        return;
      }
      total += chunk.length;
      if (total > maxStdoutBytes) {
        overflow = true;
        kill();
        return;
      }
      chunks.push(chunk);
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      if (stderr.length > 64 * 1024) stderr = stderr.slice(-64 * 1024);
      onStderr?.(chunk);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      const hint =
        (err as NodeJS.ErrnoException).code === 'ENOENT'
          ? `${command} was not found on PATH.`
          : err.message;
      reject(new CommandError(hint, command, null, stderr));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (cancelled && !overflow) {
        reject(new CommandCancelledError(command));
        return;
      }
      if (overflow) {
        reject(new CommandError(`${command} produced more than ${maxStdoutBytes} bytes of output`, command, code, stderr));
        return;
      }
      // A non-zero exit with usable output still counts (ffmpeg -f null exits 0,
      // but some builds warn); the caller validates the payload length.
      if (code === 0 || chunks.length || (onStdoutData && total > 0)) {
        resolve({ stdout: Buffer.concat(chunks), stderr });
      } else {
        const tail = stderr.trim().split('\n').slice(-8).join('\n');
        reject(new CommandError(`${command} exited with code ${code}: ${tail}`, command, code, stderr));
      }
    });
  });
}

/**
 * ffmpeg, whisper and yt-dlp run below normal priority. They are batch work
 * that will happily take every core for minutes, and the web server — which
 * shares the machine, and by default the process — would otherwise answer
 * clicks only between their time slices. The work finishes about as fast;
 * the site stays responsive while it runs.
 */
export function lowerPriority(pid: number | undefined) {
  if (!pid) return;
  try {
    os.setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Not permitted here, or the process already exited: harmless.
  }
}

