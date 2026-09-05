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
      stdio: options.input !== undefined
        ? ['pipe', options.quiet ? 'ignore' : 'inherit', options.quiet ? 'ignore' : 'inherit']
        : options.quiet ? 'ignore' : 'inherit',
      // npm/npx are .cmd shims on Windows and need a shell to resolve.
      shell: IS_WINDOWS,
      env: { ...process.env, ...options.env },
    });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
    if (options.input !== undefined) {
      child.stdin.on('error', () => {});
      child.stdin.end(options.input);
    }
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

/**
 * Read a password without printing it.
 *
 * readline has no hidden-input mode and the promises API does not expose the
 * output hook the callback API has, so stdin is read directly in raw mode and
 * nothing is echoed.
 *
 * readline is closed rather than paused first. In terminal mode it does its own
 * echoing from its own keypress listener, and pausing leaves that listener
 * attached — so the characters still appear, which is the whole thing this is
 * meant to prevent. It is recreated on the next prompt.
 */
async function askSecret(question) {
  const stdin = process.stdin;
  if (FLAGS.yes || !stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    return ask(question, '');
  }

  rl?.close();
  rl = null;
  process.stdout.write(`    ${cyan('?')} ${question} ${dim('(hidden)')} `);

  const wasRaw = stdin.isRaw;
  const previousEncoding = stdin.readableEncoding;
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');

  try {
    return await new Promise((resolve) => {
      let value = '';
      const done = (result) => {
        stdin.off('data', onData);
        stdin.setRawMode(wasRaw);
        if (previousEncoding) stdin.setEncoding(previousEncoding);
        process.stdout.write('\n');
        resolve(result);
      };
      const onData = (chunk) => {
        for (const ch of chunk) {
          if (ch === '\r' || ch === '\n') return done(value.trim());
          // Ctrl+C has to keep working: raw mode means no signal is sent.
          if (ch === '\u0003') {
            done('');
            console.log(`\n  ${dim('Cancelled.')}\n`);
            process.exit(130);
          }
          if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
          else if (ch >= ' ') value += ch;
        }
      };
      stdin.on('data', onData);
    });
  } finally {
    stdin.pause();
  }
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
    info('That is normal: the Windows and macOS installers make you choose a password.');
  } else {
    warn('no PostgreSQL server was found on this machine');
  }

  return chooseDatabase(sawServer);
}

/**
 * Ask how to get a database, and keep asking until there is one.
 *
 * Guessing credentials covers a default install and nothing else, and stopping
 * there sent people away to read documentation with a half-finished install
 * behind them. Every route out of this is offered here instead, and a wrong
 * answer just asks again.
 */
async function chooseDatabase(sawServer) {
  const dockerReady = has('docker') && capture('docker', ['info']) !== null;

  // Nobody is there to answer, so take the one option that needs no input.
  if (FLAGS.yes || !process.stdin.isTTY) {
    if (dockerReady) return startPostgresContainer();
    bail('ClipForge needs a PostgreSQL database and could not find one.', [
      'Run setup again without --yes to be walked through the options, or:',
      '  - set DATABASE_URL in .env to an existing database',
      `  - ${postgresInstallHelp()}`,
      '  - install Docker, and setup will start a database for you',
    ]);
  }

  for (;;) {
    const options = [];
    if (dockerReady) {
      options.push({
        label: `Start one in Docker ${dim('(nothing to install, recommended)')}`,
        run: () => startPostgresContainer(),
      });
    }
    options.push({
      label: sawServer
        ? 'Type the password for the server that is already running'
        : 'Type the connection details for a database I already have',
      run: () => askConnectionDetails(),
    });
    options.push({
      label: 'Install PostgreSQL now, and carry on afterwards',
      run: () => installPostgresThenRetry(),
    });

    console.log();
    options.forEach((o, i) => console.log(`    ${bold(String(i + 1) + '.')} ${o.label}`));
    console.log(`    ${bold('q.')} ${dim('Stop here')}\n`);

    const answer = (await ask(`Which one? ${dim('[1]')}`, '1')).toLowerCase();
    if (answer === 'q') {
      bail('Setup stopped without a database.', [
        'ClipForge cannot start until DATABASE_URL in .env points at a PostgreSQL.',
        'Run setup.bat / ./setup.sh again whenever you are ready.',
      ]);
    }

    const chosen = options[Number(answer) - 1];
    if (!chosen) {
      warn(`"${answer}" is not one of the options.`);
      continue;
    }

    const url = await chosen.run();
    if (url) return url;
  }
}

/** Ask for a connection, and prove it works before accepting it. */
async function askConnectionDetails() {
  console.log();
  info('Press Enter to accept the value in brackets.');

  const host = await ask(`Host ${dim('[127.0.0.1]')}`, '127.0.0.1');
  const port = await ask(`Port ${dim('[5432]')}`, '5432');
  const user = await ask(`User ${dim('[postgres]')}`, 'postgres');
  const password = await askSecret('Password');

  // Built with encodeURIComponent because a password is allowed to contain the
  // characters that give a URL its structure — an `@` or a `/` pasted in raw
  // silently produces a connection string pointing somewhere else entirely.
  const credentials = password
    ? `${encodeURIComponent(user)}:${encodeURIComponent(password)}`
    : encodeURIComponent(user);
  const url = `postgresql://${credentials}@${host}:${port}/clipforge?schema=public`;

  if (!parsePostgresUrl(url)) {
    warn('that host or port does not look right.');
    return null;
  }

  process.stdout.write(`    ${dim('checking...')}`);
  if (!(await canConnect(host, Number(port) || 5432))) {
    console.log(`\r    ${red('x')} nothing is listening on ${host}:${port}          `);
    info('Check the server is running, and that the port is right.');
    return null;
  }
  if (!(await credentialsWork(url))) {
    console.log(`\r    ${red('x')} ${host}:${port} answered, but rejected that user or password.`);
    return null;
  }

  console.log(`\r    ${green('OK')} connected to ${host}:${port} as ${user}          `);
  return url;
}

/** Print the install command, wait, then look again. */
async function installPostgresThenRetry() {
  console.log();
  info(postgresInstallHelp());
  if (IS_WINDOWS) {
    info('The installer asks you to choose a password — you will need it here.');
  }
  info('Leave this window open. Install it, then come back.');
  console.log();
  // No branch on the answer: whatever is typed, the next thing to do is look
  // again, and a failed look returns to the menu. Offering a "skip" that did
  // the same thing as Enter would just be a lie.
  await ask('Press Enter once PostgreSQL is installed and running', '');

  // A brand new install is almost never reachable with a guessed password, so
  // go straight to asking rather than failing at them one at a time.
  if (await canConnect('127.0.0.1', 5432)) {
    ok('found a server on 127.0.0.1:5432');
    return askConnectionDetails();
  }
  warn('still nothing listening on 127.0.0.1:5432');
  info('A fresh install sometimes needs the machine, or at least the terminal, restarted.');
  return null;
}

function postgresInstallHelp() {
  if (IS_WINDOWS) return 'Install with:  winget install PostgreSQL.PostgreSQL';
  if (process.platform === 'darwin') return 'Install with:  brew install postgresql && brew services start postgresql';
  return 'Install with:  sudo apt-get install -y postgresql && sudo service postgresql start';
}

/**
 * Prove we can actually sign in.
 *
 * A TCP connection only shows that something is listening — it says nothing
 * about the password. Without this the script would happily write a guessed
 * connection string into .env and fail several steps later with an error the
 * user has no way to connect back to the guess.
 *
 * The URL goes through the environment and the SQL through stdin, so neither
 * the password nor any file path reaches the command line. That is not just
 * hygiene (a password in argv is visible to every process on the machine):
 * on Windows these commands must run through a shell, because npm and npx are
 * .cmd shims, and Node does not escape arguments in shell mode — it joins them
 * with spaces. A password containing `&`, or an install path containing a
 * space, would otherwise be torn apart by cmd.exe and every candidate would
 * look like a wrong password.
 *
 * Points at the `postgres` maintenance database rather than the target, which
 * `prisma db push` creates later and need not exist yet.
 */
async function credentialsWork(url) {
  const probeUrl = new URL(url);
  probeUrl.pathname = '/postgres';
  probeUrl.search = '';

  return run('npx', ['prisma', 'db', 'execute', '--stdin', '--schema', 'prisma/schema.prisma'], {
    quiet: true,
    input: 'SELECT 1;\n',
    env: { DATABASE_URL: probeUrl.toString() },
  });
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
