#!/usr/bin/env node
/**
 * ClipForge setup.
 *
 * One command that takes a fresh checkout to a running app. Written in plain
 * Node with no dependencies so it can run *before* `npm install`, and shared by
 * the Windows (.bat) and Unix (.sh) wrappers so the logic exists once rather
 * than twice in two awkward shell dialects.
 *
 * Usage:
 *   node scripts/setup.mjs            interactive
 *   node scripts/setup.mjs --docker   run everything in containers
 *   node scripts/setup.mjs --native   use locally installed Postgres/ffmpeg
 *   node scripts/setup.mjs --yes      accept every default, no prompts
 */
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WINDOWS = process.platform === 'win32';

const args = new Set(process.argv.slice(2));
const FLAGS = {
  yes: args.has('--yes') || args.has('-y'),
  docker: args.has('--docker'),
  native: args.has('--native'),
  // null means "ask". Starting is what someone who double-clicked setup.bat
  // wants, but it must never happen unasked without a terminal: `--yes` in CI
  // would otherwise leave a foreground dev server running forever.
  start: args.has('--no-start') ? false : args.has('--start') ? true : null,
};

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = (t) => paint('1', t);
const dim = (t) => paint('2', t);
const green = (t) => paint('32', t);
const yellow = (t) => paint('33', t);
const red = (t) => paint('31', t);
const cyan = (t) => paint('36', t);

let stepNumber = 0;
const step = (title) => console.log(`\n${bold(`[${++stepNumber}] ${title}`)}`);
const ok = (msg) => console.log(`    ${green('OK')} ${msg}`);
const warn = (msg) => console.log(`    ${yellow('!')}  ${msg}`);
const info = (msg) => console.log(`       ${dim(msg)}`);

function banner() {
  console.log(`
  ${bold('ClipForge')} ${dim('- setup')}
  ${dim('Turns long videos into short-form clips.')}
`);
}

function bail(message, fixes = []) {
  console.log(`\n${red(bold('Setup stopped.'))} ${message}\n`);
  for (const fix of fixes) console.log(`  -> ${fix}`);
  console.log();
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Process helpers
// ---------------------------------------------------------------------------

/** Run a command, streaming its output. Resolves false on a non-zero exit. */
function run(command, cmdArgs, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, cmdArgs, {
      cwd: ROOT,
      stdio: options.quiet ? 'ignore' : 'inherit',
      // npm/npx are .cmd shims on Windows and need a shell to resolve.
      shell: IS_WINDOWS,
      env: { ...process.env, ...options.env },
    });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

/** Run a command and capture its output. Returns null if it is not installed. */
function capture(command, cmdArgs) {
  const result = spawnSync(command, cmdArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: IS_WINDOWS,
    timeout: 20_000,
  });
  if (result.error || result.status !== 0) return null;
  return `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
}

const has = (command, versionArg = '--version') => capture(command, [versionArg]) !== null;

/** Can we open a TCP connection? Used to test Postgres without a driver. */
function canConnect(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

let rl = null;
async function ask(question, fallback) {
  if (FLAGS.yes || !process.stdin.isTTY) return fallback;
  rl ??= createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`    ${cyan('?')} ${question} `)).trim();
  return answer || fallback;
}

async function confirm(question, fallback = true) {
  const hint = fallback ? '[Y/n]' : '[y/N]';
  const answer = await ask(`${question} ${dim(hint)}`, fallback ? 'y' : 'n');
  return /^y(es)?$/i.test(answer);
}

// ---------------------------------------------------------------------------
// Environment file
// ---------------------------------------------------------------------------

function parseEnv(text) {
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    out.set(match[1], match[2].replace(/^["']|["']$/g, ''));
  }
  return out;
}

function setEnvValue(text, key, value) {
  const line = `${key}="${value}"`;
  const pattern = new RegExp(`^\\s*${key}\\s*=.*$`, 'm');
  return pattern.test(text) ? text.replace(pattern, line) : `${text.trimEnd()}\n${line}\n`;
}

const PLACEHOLDER_SECRET = 'change-me-to-a-long-random-string-at-least-32-chars';

async function ensureEnvFile(databaseUrl) {
  const envPath = path.join(ROOT, '.env');
  const examplePath = path.join(ROOT, '.env.example');

  let text;
  if (existsSync(envPath)) {
    text = await readFile(envPath, 'utf8');
    ok('.env already exists, keeping your settings');
  } else {
    if (!existsSync(examplePath)) bail('.env.example is missing from this checkout.');
    text = await readFile(examplePath, 'utf8');
    ok('created .env from .env.example');
  }

  const current = parseEnv(text);

  // A real secret, generated once and never overwritten.
  const secret = current.get('AUTH_SECRET') ?? '';
  if (!secret || secret === PLACEHOLDER_SECRET || secret.length < 32) {
    text = setEnvValue(text, 'AUTH_SECRET', randomBytes(48).toString('base64'));
    ok('generated a signing secret');
  } else {
    ok('signing secret already set');
  }

  if (databaseUrl && current.get('DATABASE_URL') !== databaseUrl) {
    text = setEnvValue(text, 'DATABASE_URL', databaseUrl);
    ok('database connection configured');
  }

  await writeFile(envPath, text);
  return parseEnv(text);
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const DOCKER_DATABASE_URL = 'postgresql://clipforge:clipforge@127.0.0.1:5433/clipforge?schema=public';
const DEFAULT_DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/clipforge?schema=public';

function dockerCompose() {
  // Docker Desktop ships `docker compose`; older installs have the standalone
  // `docker-compose` binary. Support both rather than assuming.
  if (capture('docker', ['compose', 'version']) !== null) return ['docker', ['compose']];
  if (has('docker-compose')) return ['docker-compose', []];
  return null;
}

/** Everything in containers: no Node, Postgres or ffmpeg needed on the host. */
/**
 * Run everything in containers.
 *
 * Returns false when the stack could not be started but a local install is
 * still worth trying. Docker being present says nothing about Docker being
 * usable: the daemon may be stopped, Compose may be missing, and on a
 * locked-down or proxied network the image pull is refused outright. None of
 * that stops a local install from working, so unless Docker was explicitly
 * asked for, a failure here hands back to the caller instead of dead-ending
 * someone who just wants the app running.
 */
async function setupWithDocker({ canFallBack = false } = {}) {
  step('Starting ClipForge with Docker');

  const compose = dockerCompose();
  if (!compose) {
    if (canFallBack) return giveUpOnDocker('Docker Compose is not available.');
    bail('Docker is installed but Docker Compose is not available.', [
      'Install Docker Desktop, which includes Compose: https://docs.docker.com/get-docker/',
    ]);
  }

  if (capture('docker', ['info']) === null) {
    if (canFallBack) return giveUpOnDocker('the Docker daemon is not running.');
    bail('Docker is installed but the daemon is not running.', [
      IS_WINDOWS || process.platform === 'darwin'
        ? 'Start Docker Desktop, wait for it to say "running", then run this again.'
        : 'Start it with: sudo systemctl start docker',
    ]);
  }
  ok('Docker is running');

  await ensureEnvFile(null);

  const [cmd, base] = compose;
  info('Building the image and starting the containers.');
  info('The first run downloads and compiles a lot, so give it a few minutes.');

  const started = await run(cmd, [...base, 'up', '--build', '-d']);
  if (!started) {
    if (canFallBack) {
      return giveUpOnDocker('Docker could not build or start the containers.', [
        'This is usually a network that blocks the image registry, or no disk space.',
        `The full error is above, and in: ${[cmd, ...base, 'logs'].join(' ')}`,
      ]);
    }
    bail('Docker Compose could not start the stack.', [
      `See what went wrong with: ${[cmd, ...base, 'logs'].join(' ')}`,
    ]);
  }

  ok('containers are up');
  await waitForApp('http://localhost:3000');
  finish('http://localhost:3000', [
    `Stop it with:   ${[cmd, ...base, 'down'].join(' ')}`,
    `View the logs:  ${[cmd, ...base, 'logs', '-f'].join(' ')}`,
  ]);
  return true;
}

/** Explain why Docker is being abandoned, then let the local path take over. */
function giveUpOnDocker(reason, details = []) {
  warn(reason);
  for (const line of details) info(line);
  info('Falling back to a local install, which does not need Docker.');
  return false;
}

/** Node, Postgres and ffmpeg installed on the machine. */
async function setupNative() {
  // --- Node ---------------------------------------------------------------
  step('Checking Node.js');
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) {
    bail(`Node ${process.version} is too old. ClipForge needs Node 20 or newer.`, [
      'Download the LTS build from https://nodejs.org',
    ]);
  }
  ok(`Node ${process.version}`);

  // --- Dependencies -------------------------------------------------------
  step('Installing dependencies');
  if (existsSync(path.join(ROOT, 'node_modules', '.package-lock.json'))) {
    ok('already installed');
  } else {
    info('This takes a minute or two the first time.');
    if (!(await run('npm', ['install']))) {
      bail('npm install failed.', ['Check the errors above, then run this script again.']);
    }
    ok('dependencies installed');
  }

  // --- Database -----------------------------------------------------------
  step('Setting up the database');
  const databaseUrl = await resolveDatabase();
  const env = await ensureEnvFile(databaseUrl);

  step('Creating the database schema');
  const pushed = await run('npx', ['prisma', 'db', 'push', '--skip-generate'], {
    env: { DATABASE_URL: databaseUrl },
  });
  if (!pushed) {
    bail('Could not create the database schema.', [
      'Check that the database exists and the credentials in .env are right.',
      'Then run: npm run db:push',
    ]);
  }
  await run('npx', ['prisma', 'generate'], { quiet: true });
  ok('schema ready');

  // --- ffmpeg -------------------------------------------------------------
  step('Checking ffmpeg');
  const ffmpegPath = env.get('FFMPEG_PATH') || 'ffmpeg';
  const version = capture(ffmpegPath, ['-version']);
  if (version) {
    ok(version.split('\n')[0].split(' ').slice(0, 3).join(' '));
  } else {
    warn('ffmpeg was not found');
    info('ClipForge starts without it, but cannot process or render video.');
    info(ffmpegHelp());
  }

  // --- Go -----------------------------------------------------------------
  const shouldStart =
    FLAGS.start ??
    (process.stdin.isTTY ? await confirm('Start ClipForge now?', true) : false);
  if (shouldStart) {
    rl?.close();
    console.log(`\n  ${green('Starting...')} ${dim('press Ctrl+C to stop')}\n`);
    await run('npm', ['run', 'dev']);
    return;
  }
  finish(null, ['Start it with:  npm run dev']);
}

function ffmpegHelp() {
  if (IS_WINDOWS) return 'Install with:  winget install Gyan.FFmpeg    (then reopen your terminal)';
  if (process.platform === 'darwin') return 'Install with:  brew install ffmpeg';
  return 'Install with:  sudo apt-get install -y ffmpeg';
}

/**
 * Find a usable Postgres, offering to run one in Docker when the host has none.
 * Postgres is the prerequisite people most often lack.
 */
async function resolveDatabase() {
  const envPath = path.join(ROOT, '.env');
  const existing = existsSync(envPath)
    ? parseEnv(await readFile(envPath, 'utf8')).get('DATABASE_URL')
    : null;

  // Credentials worth guessing, in order. A default Postgres install answers to
  // one of these; anything else the user has to tell us about.
  const osUser = process.env.USER || process.env.USERNAME || 'postgres';
  const candidates = [
    existing,
    DEFAULT_DATABASE_URL,
    'postgresql://postgres@127.0.0.1:5432/clipforge?schema=public',
    `postgresql://${encodeURIComponent(osUser)}@127.0.0.1:5432/clipforge?schema=public`,
  ].filter(Boolean);

  let sawServer = false;

  for (const candidate of candidates) {
    const target = parsePostgresUrl(candidate);
    if (!target) continue;

    // Cheap reject first: no point authenticating against a closed port.
    if (!(await canConnect(target.host, target.port))) continue;
    sawServer = true;

    if (await credentialsWork(candidate)) {
      ok(`PostgreSQL reachable at ${target.host}:${target.port} as ${target.user}`);
      return candidate;
    }
  }

  // Distinguish "no server" from "server present but we cannot get in" — the
  // fixes are completely different, and a wrong password is otherwise reported
  // much later as an unexplained schema failure.
  if (sawServer) {
    warn('a PostgreSQL server is running, but none of the usual credentials worked');
  } else {
    warn('no PostgreSQL server found');
  }

  if (has('docker') && capture('docker', ['info']) !== null) {
    if (await confirm('Run PostgreSQL in Docker for you?', true)) {
      return startPostgresContainer();
    }
  }

  bail(
    sawServer
      ? 'A PostgreSQL server is running but ClipForge could not sign in to it.'
      : 'ClipForge needs a PostgreSQL database.',
    sawServer
      ? [
          'Put a working connection string in .env, for example:',
          '  DATABASE_URL="postgresql://USER:PASSWORD@127.0.0.1:5432/clipforge?schema=public"',
          'Then run this script again. The database itself is created for you.',
          'Or install Docker and re-run to have a database started for you.',
        ]
      : [
          'Install PostgreSQL: https://www.postgresql.org/download/',
          'Or install Docker and run this script again to have one started for you.',
          'Or set DATABASE_URL in .env to an existing database and re-run.',
        ],
  );
}

/**
 * Prove we can actually sign in.
 *
 * A TCP connection only shows that something is listening — it says nothing
 * about the password. Without this the script would happily write a guessed
 * connection string into .env and fail several steps later with an error the
 * user has no way to connect back to the guess.
 *
 * Probes the `postgres` maintenance database rather than the target, because
 * the target is created by `prisma db push` and need not exist yet.
 */
async function credentialsWork(url) {
  const probeUrl = new URL(url);
  probeUrl.pathname = '/postgres';
  probeUrl.search = '';

  const probeFile = path.join(ROOT, 'node_modules', '.cache', 'clipforge-db-probe.sql');
  const { mkdir, rm } = await import('node:fs/promises');
  await mkdir(path.dirname(probeFile), { recursive: true });
  await writeFile(probeFile, 'SELECT 1;\n');

  try {
    return await run('npx', ['prisma', 'db', 'execute', '--url', probeUrl.toString(), '--file', probeFile], {
      quiet: true,
    });
  } finally {
    await rm(probeFile, { force: true }).catch(() => {});
  }
}

function parsePostgresUrl(url) {
  try {
    const parsed = new URL(url);
    return {
      host: parsed.hostname,
      port: Number(parsed.port || 5432),
      user: decodeURIComponent(parsed.username || 'postgres'),
    };
  } catch {
    return null;
  }
}

/** A Postgres container on port 5433, so it cannot clash with a local install. */
async function startPostgresContainer() {
  step('Starting PostgreSQL in Docker');
  const name = 'clipforge-postgres';

  const existing = capture('docker', ['ps', '-aq', '-f', `name=^${name}$`]);
  if (existing) {
    await run('docker', ['start', name], { quiet: true });
    ok('reused the existing clipforge-postgres container');
  } else {
    const created = await run(
      'docker',
      [
        'run', '-d',
        '--name', name,
        '--restart', 'unless-stopped',
        '-e', 'POSTGRES_USER=clipforge',
        '-e', 'POSTGRES_PASSWORD=clipforge',
        '-e', 'POSTGRES_DB=clipforge',
        '-p', '5433:5432',
        '-v', 'clipforge-pgdata:/var/lib/postgresql/data',
        'postgres:16-alpine',
      ],
      { quiet: true },
    );
    if (!created) bail('Could not start the PostgreSQL container.', ['Check that Docker is running.']);
    ok('started a PostgreSQL container on port 5433');
  }

  process.stdout.write('       waiting for it to accept connections');
  for (let i = 0; i < 60; i++) {
    // The port opens slightly before the server can authenticate, so check both.
    if (await canConnect('127.0.0.1', 5433, 1000)) {
      if (capture('docker', ['exec', name, 'pg_isready', '-U', 'clipforge']) !== null) {
        console.log(`\r    ${green('OK')} database is ready                          `);
        return DOCKER_DATABASE_URL;
      }
    }
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log();
  bail('The PostgreSQL container did not become ready in time.', [
    'Check it with: docker logs clipforge-postgres',
  ]);
}

async function waitForApp(url) {
  process.stdout.write('       waiting for the app to respond');
  for (let i = 0; i < 90; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      // A redirect to /login or a 401 both mean the server is answering.
      if (res.ok || res.status === 307 || res.status === 401) {
        console.log(`\r    ${green('OK')} the app is responding                     `);
        return true;
      }
    } catch {
      // Not up yet.
    }
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.log();
  warn('the app did not respond in time, it may still be starting');
  return false;
}

function finish(url, extra = []) {
  rl?.close();
  console.log(`\n  ${green(bold('ClipForge is ready.'))}\n`);
  if (url) console.log(`  Open ${bold(cyan(url))} and create an account.\n`);
  for (const line of extra) console.log(`  ${dim(line)}`);
  console.log(`  ${dim('Check your setup:  npm run doctor')}`);
  console.log();
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  banner();

  const dockerReady = has('docker') && capture('docker', ['info']) !== null;

  let useDocker = FLAGS.docker;
  if (!FLAGS.docker && !FLAGS.native) {
    if (dockerReady) {
      console.log(`  ${dim('Docker is available. Two ways to run ClipForge:')}\n`);
      console.log(`    ${bold('1. Docker')}  ${dim('- everything included, nothing else to install')}`);
      console.log(`    ${bold('2. Local')}   ${dim('- needs Node, PostgreSQL and ffmpeg on this machine')}\n`);
      useDocker = (await ask('Which one? [1]', '1')) !== '2';
    } else {
      console.log(`  ${dim('Docker was not detected, so this will set up a local install.')}`);
      console.log(`  ${dim('Docker gives a one-command setup: https://docs.docker.com/get-docker/')}`);
    }
  }

  if (useDocker) {
    if (!dockerReady) {
      bail('Docker was requested but is not available.', [
        'Install Docker Desktop: https://docs.docker.com/get-docker/',
        'Or run with --native to use a local Node, PostgreSQL and ffmpeg.',
      ]);
    }
    // Only fall back when Docker was this script's idea, not the user's:
    // `--docker` is an instruction, and silently doing something else would
    // be worse than stopping.
    if (await setupWithDocker({ canFallBack: !FLAGS.docker })) return;
  }
  await setupNative();
}

main()
  .catch((err) => {
    rl?.close();
    console.error(`\n${red('Setup failed:')} ${err?.message ?? err}\n`);
    process.exit(1);
  })
  .finally(() => rl?.close());
