/**
 * Environment check.
 *
 * Answers "why isn't this working?" before the user has to guess. Every line
 * says what is wrong and what to do about it.
 */
import 'dotenv/config';
import { ytDlpCandidates } from '../src/video/locate';
import { existsSync } from 'node:fs';
import path from 'node:path';

type Status = 'ok' | 'warn' | 'fail';

const results: Array<{ status: Status; label: string; detail: string; fix?: string }> = [];

function record(status: Status, label: string, detail: string, fix?: string) {
  results.push({ status, label, detail, fix });
}

const basename = (p: string) => path.basename(p);

/**
 * Ask Ollama what it has installed.
 *
 * Deliberately a local copy rather than an import from src/: this script runs
 * under plain tsx, and anything under src/ pulls in `server-only`, which
 * throws outside a bundler.
 */
async function listOllamaModels(baseUrl: string, timeoutMs: number): Promise<string[] | null> {
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const json = (await res.json()) as { models?: Array<{ name?: string }> };
    return (json.models ?? []).map((m) => m.name ?? '').filter(Boolean);
  } catch {
    return null;
  }
}

/** A bare command name (not a path) is fine if the OS can find it. */
function isOnPath(command: string): boolean {
  return !command.includes('/') && !command.includes('\\');
}

async function main() {
  console.log('\nClipForge environment check\n' + '─'.repeat(60));

  // --- Node ---------------------------------------------------------------
  const major = Number(process.versions.node.split('.')[0]);
  record(
    major >= 20 ? 'ok' : 'fail',
    'Node.js',
    process.version,
    major >= 20 ? undefined : 'ClipForge needs Node 20 or newer.',
  );

  // --- Environment --------------------------------------------------------
  if (!process.env.DATABASE_URL) {
    record('fail', 'DATABASE_URL', 'not set', 'Copy .env.example to .env and set DATABASE_URL.');
  } else {
    record('ok', 'DATABASE_URL', maskUrl(process.env.DATABASE_URL));
  }

  const secret = process.env.AUTH_SECRET ?? '';
  if (secret.length < 32) {
    record(
      'fail',
      'AUTH_SECRET',
      secret ? `too short (${secret.length} chars)` : 'not set',
      'Generate one with: openssl rand -base64 48',
    );
  } else if (secret.startsWith('change-me')) {
    record('fail', 'AUTH_SECRET', 'still the placeholder value', 'Generate a real one: openssl rand -base64 48');
  } else {
    record('ok', 'AUTH_SECRET', `${secret.length} characters`);
  }

  // --- ffmpeg -------------------------------------------------------------
  const { commandExists, runCommand } = await import('../src/video/process');
  const ffmpegPath = process.env.FFMPEG_PATH || 'ffmpeg';
  const ffprobePath = process.env.FFPROBE_PATH || 'ffprobe';

  const ffmpegVersion = await commandExists(ffmpegPath);
  if (!ffmpegVersion) {
    record(
      'fail',
      'ffmpeg',
      `"${ffmpegPath}" not found`,
      'Install it (apt install ffmpeg / brew install ffmpeg) or set FFMPEG_PATH.',
    );
  } else {
    record('ok', 'ffmpeg', ffmpegVersion.replace('ffmpeg version ', '').split(' ')[0]);

    // The encoders and filters the renderer actually depends on.
    const { stdout: encoders } = await runCommand(ffmpegPath, ['-hide_banner', '-encoders'], {
      timeoutMs: 15_000,
    }).catch(() => ({ stdout: '' }));
    const { stdout: filters } = await runCommand(ffmpegPath, ['-hide_banner', '-filters'], {
      timeoutMs: 15_000,
    }).catch(() => ({ stdout: '' }));

    for (const [name, haystack, why] of [
      ['libx264', encoders, 'H.264 video encoding — required to render clips'],
      ['aac', encoders, 'AAC audio encoding — required to render clips'],
    ] as const) {
      record(
        haystack.includes(` ${name} `) ? 'ok' : 'fail',
        `  ffmpeg: ${name}`,
        haystack.includes(` ${name} `) ? 'available' : 'missing',
        haystack.includes(` ${name} `) ? undefined : `Rebuild ffmpeg with ${name}. Needed for ${why}.`,
      );
    }

    const hasAss = /\bass\b/.test(filters) && /subtitles/.test(filters);
    record(
      hasAss ? 'ok' : 'fail',
      '  ffmpeg: libass',
      hasAss ? 'available' : 'missing',
      hasAss ? undefined : 'Rebuild ffmpeg with libass — required to burn in captions.',
    );
  }

  const ffprobeVersion = await commandExists(ffprobePath);
  record(
    ffprobeVersion ? 'ok' : 'fail',
    'ffprobe',
    ffprobeVersion ? ffprobeVersion.replace('ffprobe version ', '').split(' ')[0] : `"${ffprobePath}" not found`,
    ffprobeVersion ? undefined : 'Usually ships with ffmpeg. Set FFPROBE_PATH if it lives elsewhere.',
  );

  // --- Database -----------------------------------------------------------
  if (process.env.DATABASE_URL) {
    try {
      const { prisma } = await import('../src/lib/db');
      await prisma.$queryRaw`SELECT 1`;
      const users = await prisma.user.count();
      const projects = await prisma.project.count();
      record('ok', 'Database', `connected — ${users} user(s), ${projects} project(s)`);
      await prisma.$disconnect();
    } catch (err) {
      const message = (err as Error).message.split('\n')[0];
      record(
        'fail',
        'Database',
        message.slice(0, 90),
        message.includes('does not exist')
          ? 'Create the database, then run: npx prisma db push'
          : 'Check Postgres is running and DATABASE_URL is correct, then: npx prisma db push',
      );
    }
  }

  // --- Storage ------------------------------------------------------------
  const driver = process.env.STORAGE_DRIVER || 'local';
  if (driver === 'local') {
    const dir = path.resolve(process.env.STORAGE_LOCAL_DIR || './storage');
    record(
      existsSync(dir) ? 'ok' : 'warn',
      'Storage',
      `local — ${dir}`,
      existsSync(dir) ? undefined : 'The directory is created on first upload.',
    );
  } else {
    const missing = ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].filter((k) => !process.env[k]);
    record(
      missing.length ? 'fail' : 'ok',
      'Storage',
      missing.length ? `s3 — missing ${missing.join(', ')}` : `s3 — ${process.env.S3_BUCKET}`,
      missing.length ? 'Set the missing S3 variables, or switch STORAGE_DRIVER back to "local".' : undefined,
    );
  }

  // --- Importing from a platform -------------------------------------------
  // Optional: without it a YouTube link is refused with an explanation, and
  // uploading a file still works.
  // The same search the app does: PATH, then where pip, winget, scoop and
  // Homebrew put it, then `python -m yt_dlp`.
  let ytDlpFound: { version: string; via: string; command: string } | null = null;
  for (const inv of ytDlpCandidates(process.env.YTDLP_PATH || 'yt-dlp')) {
    const version = await commandExists(inv.command, [...inv.prefix, '--version'], 60_000);
    if (version) {
      ytDlpFound = { version, via: inv.via, command: [inv.command, ...inv.prefix].join(' ') };
      break;
    }
  }
  if (ytDlpFound) {
    record('ok', 'yt-dlp', `${ytDlpFound.version} — found via ${ytDlpFound.via} (${ytDlpFound.command})`);
  } else {
    record(
      'warn',
      'yt-dlp',
      'not found — YouTube and similar links cannot be imported',
      'Install it with: pip install -U yt-dlp   (or winget install yt-dlp.yt-dlp). If it is installed, set YTDLP_PATH in .env to its full path. Uploads work without it.',
    );
  }

  // --- Providers ----------------------------------------------------------
  const anthropic = Boolean(process.env.ANTHROPIC_API_KEY);
  const openai = Boolean(process.env.OPENAI_API_KEY);
  const deepgram = Boolean(process.env.DEEPGRAM_API_KEY);
  const localWhisper = Boolean(process.env.LOCAL_WHISPER_PATH && process.env.LOCAL_WHISPER_MODEL);
  const ollamaModel = process.env.OLLAMA_MODEL ?? '';
  const forceDemo = process.env.FORCE_DEMO_MODE === 'true';

  // A named model is not a running one, and the difference stays invisible
  // until a clip is generated — so ask Ollama before claiming the analysis
  // provider works, rather than trusting what .env says.
  let ollamaReady = false;
  if (ollamaModel) {
    const base = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
    const installed = await listOllamaModels(base, 2500);
    if (installed === null) {
      record('warn', 'Ollama', `not answering at ${base}`, 'Start Ollama, or run `npm run setup:ai` again.');
    } else if (!installed.includes(ollamaModel)) {
      record('warn', 'Ollama', `running, but "${ollamaModel}" is not installed`, `Pull it with: ollama pull ${ollamaModel}`);
    } else {
      ollamaReady = true;
      record('ok', 'Ollama', `running, ${ollamaModel} installed`);
    }
  }

  const analysisReady = anthropic || openai || ollamaReady;
  record(
    analysisReady ? 'ok' : 'warn',
    'Analysis provider',
    anthropic
      ? 'Anthropic'
      : openai
        ? 'OpenAI'
        : ollamaModel
          ? `local model (${ollamaModel})${ollamaReady ? '' : ' — not usable yet'}`
          : 'built-in heuristic engine (demo mode)',
    analysisReady
      ? undefined
      : 'Run `npm run setup:ai` for a local model, or set ANTHROPIC_API_KEY / OPENAI_API_KEY.',
  );

  record(
    deepgram || openai || localWhisper ? 'ok' : 'warn',
    'Transcription provider',
    deepgram ? 'Deepgram' : openai ? 'OpenAI Whisper' : localWhisper ? 'local whisper.cpp' : 'demo transcript',
    deepgram || openai || localWhisper
      ? undefined
      : 'Run `npm run setup:ai` for local transcription, or set DEEPGRAM_API_KEY / OPENAI_API_KEY.',
  );

  // Same reasoning: a path in .env proves nothing about a file on disk.
  if (localWhisper) {
    const binary = process.env.LOCAL_WHISPER_PATH!;
    const model = process.env.LOCAL_WHISPER_MODEL!;
    const missing = [
      !existsSync(binary) && !isOnPath(binary) ? `binary not found at ${binary}` : null,
      !existsSync(model) ? `model not found at ${model}` : null,
    ].filter(Boolean);
    if (missing.length) {
      record('fail', 'whisper.cpp files', missing.join('; '), 'Run `npm run setup:ai` to download them again.');
    } else {
      record('ok', 'whisper.cpp files', `${basename(binary)} + ${basename(model)}`);
    }
  }

  if (forceDemo) {
    record('warn', 'FORCE_DEMO_MODE', 'enabled — providers are bypassed', 'Set it to false to use real providers.');
  }

  // --- Report -------------------------------------------------------------
  console.log();
  for (const r of results) {
    const icon = r.status === 'ok' ? '✓' : r.status === 'warn' ? '!' : '✗';
    console.log(`${icon} ${r.label.padEnd(24)} ${r.detail}`);
    if (r.fix) console.log(`  ${' '.repeat(24)} → ${r.fix}`);
  }

  const failures = results.filter((r) => r.status === 'fail').length;
  const warnings = results.filter((r) => r.status === 'warn').length;

  console.log('─'.repeat(60));
  if (failures > 0) {
    console.log(`${failures} problem(s) must be fixed before ClipForge will work.\n`);
    process.exit(1);
  }
  console.log(
    warnings > 0
      ? `Ready to run, with ${warnings} stage(s) in demo mode.\n`
      : 'Everything is configured. All stages will use real providers.\n',
  );
}

function maskUrl(url: string): string {
  return url.replace(/\/\/([^:]+):([^@]+)@/, '//$1:••••@');
}

main().catch((err) => {
  console.error('\nThe check itself failed:', err);
  process.exit(1);
});
