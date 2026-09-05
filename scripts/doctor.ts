/**
 * Environment check.
 *
 * Answers "why isn't this working?" before the user has to guess. Every line
 * says what is wrong and what to do about it.
 */
import 'dotenv/config';
import { existsSync } from 'node:fs';
import path from 'node:path';

type Status = 'ok' | 'warn' | 'fail';

const results: Array<{ status: Status; label: string; detail: string; fix?: string }> = [];

function record(status: Status, label: string, detail: string, fix?: string) {
  results.push({ status, label, detail, fix });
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

  // --- Providers ----------------------------------------------------------
  const anthropic = Boolean(process.env.ANTHROPIC_API_KEY);
  const openai = Boolean(process.env.OPENAI_API_KEY);
  const deepgram = Boolean(process.env.DEEPGRAM_API_KEY);
  const localWhisper = Boolean(process.env.LOCAL_WHISPER_PATH && process.env.LOCAL_WHISPER_MODEL);
  const forceDemo = process.env.FORCE_DEMO_MODE === 'true';

  record(
    anthropic || openai ? 'ok' : 'warn',
    'Analysis provider',
    anthropic ? 'Anthropic' : openai ? 'OpenAI' : 'built-in heuristic engine (demo mode)',
    anthropic || openai ? undefined : 'Set ANTHROPIC_API_KEY or OPENAI_API_KEY for LLM-refined analysis.',
  );

  record(
    deepgram || openai || localWhisper ? 'ok' : 'warn',
    'Transcription provider',
    deepgram ? 'Deepgram' : openai ? 'OpenAI Whisper' : localWhisper ? 'local whisper.cpp' : 'demo transcript',
    deepgram || openai || localWhisper
      ? undefined
      : 'Set DEEPGRAM_API_KEY, OPENAI_API_KEY, or LOCAL_WHISPER_PATH + LOCAL_WHISPER_MODEL.',
  );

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
