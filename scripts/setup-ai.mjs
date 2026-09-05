#!/usr/bin/env node
/**
 * Set up the local AI stack, so nothing leaves this machine.
 *
 *   npm run setup:ai
 *
 * Two halves, matching the two things the pipeline asks a model for:
 *
 *   Transcription -> whisper.cpp. Prebuilt binaries exist for Windows and
 *     Linux, so this downloads one plus a ggml model. Whisper is what the
 *     hosted clipping tools use too, so this is not a downgrade — the
 *     large-v3-turbo weights are the same ones behind most paid APIs.
 *
 *   Titles, hooks, hashtags and clip judgement -> Ollama. It installs in one
 *     click, manages its own model files, and can constrain generation to a
 *     JSON schema, which is what makes a small model reliable enough to sit
 *     in a pipeline.
 *
 * Everything is written to .env, and every step is skippable: half a local
 * setup is still useful, because the two providers are independent.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { chmod, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { bold, dim, cyan, green, red, step, ok, warn, info, bail, humanBytes } from './lib/ui.mjs';
import { readEnvFile, updateEnvFile } from './lib/env-file.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = path.join(ROOT, '.env');
const AI_DIR = path.join(ROOT, '.local-ai');
const IS_WINDOWS = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

const args = new Set(process.argv.slice(2));
const FLAGS = {
  yes: args.has('--yes') || args.has('-y'),
  whisperOnly: args.has('--whisper-only'),
  llmOnly: args.has('--llm-only'),
};

// whisper.cpp publishes prebuilt binaries on its rolling `bNNNN` tags, not on
// the vX.Y.Z ones, which carry source only. Pinned so a setup that worked
// yesterday still works today; override with WHISPER_CPP_TAG if it ages out.
const WHISPER_TAG = process.env.WHISPER_CPP_TAG || 'b4938';
const WHISPER_ASSET = {
  win32: { x64: 'whisper-bin-x64.zip' },
  linux: { x64: 'whisper-bin-ubuntu-x64.tar.gz', arm64: 'whisper-bin-ubuntu-arm64.tar.gz' },
};

/**
 * Models, smallest first. Sizes are the download.
 *
 * large-v3-turbo is the default because the request was quality on par with
 * the paid tools, and it is the same architecture they run — quantised to
 * q5_0 it stays under 600 MB and still runs on CPU.
 */
const WHISPER_MODELS = [
  { key: 'base', file: 'ggml-base.bin', size: '148 MB', note: 'fastest, noticeably weaker' },
  { key: 'small', file: 'ggml-small.bin', size: '488 MB', note: 'good balance' },
  { key: 'turbo', file: 'ggml-large-v3-turbo-q5_0.bin', size: '574 MB', note: 'best quality, still fast' },
];
const MODEL_BASE_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';

const DEFAULT_OLLAMA_MODEL = 'qwen2.5:7b';

let rl = null;
async function ask(question, fallback) {
  if (FLAGS.yes || !process.stdin.isTTY) return fallback;
  rl ??= createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`    ${cyan('?')} ${question} `)).trim();
  return answer || fallback;
}
async function confirm(question, fallback = true) {
  const answer = await ask(`${question} ${dim(fallback ? '[Y/n]' : '[y/N]')}`, fallback ? 'y' : 'n');
  return /^y(es)?$/i.test(answer);
}

function run(command, cmdArgs, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, cmdArgs, {
      cwd: ROOT,
      stdio: options.quiet ? 'ignore' : 'inherit',
      shell: IS_WINDOWS,
      env: { ...process.env, ...options.env },
    });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}
function capture(command, cmdArgs) {
  const res = spawnSync(command, cmdArgs, { cwd: ROOT, encoding: 'utf8', shell: IS_WINDOWS, timeout: 20_000 });
  if (res.error || res.status !== 0) return null;
  return `${res.stdout ?? ''}${res.stderr ?? ''}`.trim();
}
const has = (cmd) => capture(IS_WINDOWS ? 'where' : 'which', [cmd]) !== null;

// ---------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------

/**
 * Fetch to a file, showing progress, and only move it into place once it is
 * whole — a half-downloaded 574 MB model that looks like a model is far worse
 * than no model, because the failure surfaces much later as a broken decode.
 */
async function download(url, dest, label) {
  const tmp = `${dest}.part`;
  await mkdir(path.dirname(dest), { recursive: true });
  await rm(tmp, { force: true });

  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`${label}: server answered ${res.status} for ${url}`);
  }
  const total = Number(res.headers.get('content-length')) || 0;

  let done = 0;
  let lastPaint = 0;
  const out = createWriteStream(tmp);
  for await (const chunk of res.body) {
    done += chunk.length;
    out.write(chunk);
    const now = Date.now();
    if (now - lastPaint > 250) {
      lastPaint = now;
      const pct = total ? ` ${Math.round((done / total) * 100)}%` : '';
      process.stdout.write(`\r       ${dim(`${label}: ${humanBytes(done)}${total ? ` / ${humanBytes(total)}` : ''}${pct}`)}   `);
    }
  }
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));

  if (total && done !== total) {
    await rm(tmp, { force: true });
    throw new Error(`${label}: download stopped at ${humanBytes(done)} of ${humanBytes(total)}`);
  }
  await rename(tmp, dest);
  process.stdout.write(`\r${' '.repeat(70)}\r`);
  return done;
}

/** tar handles .zip too on Windows 10+, and is present everywhere else. */
async function extract(archive, into) {
  await mkdir(into, { recursive: true });
  if (await run('tar', ['-xf', archive, '-C', into], { quiet: true })) return true;
  if (IS_WINDOWS) {
    return run('powershell', ['-NoProfile', '-Command',
      `Expand-Archive -Force -LiteralPath '${archive}' -DestinationPath '${into}'`], { quiet: true });
  }
  return false;
}

/** whisper.cpp names its CLI `whisper-cli` now and `main` in older builds. */
async function findWhisperBinary(dir) {
  const wanted = IS_WINDOWS
    ? ['whisper-cli.exe', 'main.exe']
    : ['whisper-cli', 'main'];
  const walk = async (d, depth = 0) => {
    if (depth > 3) return null;
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const name of wanted) {
      const hit = entries.find((e) => e.isFile() && e.name === name);
      if (hit) return path.join(d, hit.name);
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const found = await walk(path.join(d, e.name), depth + 1);
      if (found) return found;
    }
    return null;
  };
  return walk(dir);
}

// ---------------------------------------------------------------------------
// Whisper
// ---------------------------------------------------------------------------

async function setupWhisper() {
  step('Local transcription (whisper.cpp)');

  const current = await readEnvFile(ENV_PATH);
  const existingBin = current.get('LOCAL_WHISPER_PATH');
  const existingModel = current.get('LOCAL_WHISPER_MODEL');
  if (existingBin && existingModel && existsSync(existingBin) && existsSync(existingModel)) {
    ok('already set up');
    info(`binary: ${existingBin}`);
    info(`model:  ${existingModel}`);
    if (!(await confirm('Set it up again?', false))) return { skipped: true };
  }

  // --- the binary ---------------------------------------------------------
  let binary = null;

  const asset = WHISPER_ASSET[process.platform]?.[process.arch];
  if (asset) {
    const url = `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_TAG}/${asset}`;
    info(`Downloading whisper.cpp ${WHISPER_TAG} for ${process.platform}/${process.arch}.`);
    const archive = path.join(AI_DIR, asset);
    try {
      await download(url, archive, 'whisper.cpp');
      const into = path.join(AI_DIR, 'whisper');
      await rm(into, { recursive: true, force: true });
      if (!(await extract(archive, into))) throw new Error('could not unpack the archive');
      await rm(archive, { force: true });
      binary = await findWhisperBinary(into);
      if (binary && !IS_WINDOWS) await chmod(binary, 0o755);
    } catch (err) {
      warn(`could not fetch a prebuilt binary: ${err.message}`);
    }
  } else if (IS_MAC) {
    // Apple releases carry only an xcframework, not a runnable CLI.
    info('There is no prebuilt whisper.cpp CLI for macOS.');
  }

  if (!binary) {
    // Maybe one is already installed system-wide.
    for (const name of ['whisper-cli', 'whisper-cpp', 'main']) {
      if (has(name)) {
        binary = name;
        ok(`using the ${name} already on your PATH`);
        break;
      }
    }
  }

  if (!binary) {
    warn('no whisper.cpp binary available');
    info(IS_MAC ? 'Install it with:  brew install whisper-cpp' : 'Build it from https://github.com/ggml-org/whisper.cpp');
    info('Then run this again, or set LOCAL_WHISPER_PATH in .env yourself.');
    return { skipped: true };
  }
  ok(`binary ready: ${binary}`);

  // --- the model ----------------------------------------------------------
  console.log();
  WHISPER_MODELS.forEach((m, i) => {
    const mark = m.key === 'turbo' ? dim(' (default)') : '';
    console.log(`    ${bold(String(i + 1) + '.')} ${m.key.padEnd(6)} ${dim(`${m.size} - ${m.note}`)}${mark}`);
  });
  console.log();
  const pick = await ask(`Which model? ${dim('[3]')}`, '3');
  const chosen = WHISPER_MODELS[Number(pick) - 1] ?? WHISPER_MODELS[2];

  const modelPath = path.join(AI_DIR, 'models', chosen.file);
  if (existsSync(modelPath)) {
    ok(`${chosen.file} is already downloaded`);
  } else {
    info(`Downloading ${chosen.file} (${chosen.size}). This is the slow part.`);
    try {
      await download(`${MODEL_BASE_URL}/${chosen.file}`, modelPath, chosen.key);
      ok(`model ready: ${chosen.file}`);
    } catch (err) {
      warn(`could not download the model: ${err.message}`);
      info(`Fetch it by hand from ${MODEL_BASE_URL}/${chosen.file}`);
      info(`and put it at ${modelPath}, then run this again.`);
      return { skipped: true };
    }
  }

  // --- prove it runs ------------------------------------------------------
  // A downloaded binary that cannot execute here (missing runtime, wrong
  // arch) must not be written into .env as if it worked.
  const probe = capture(binary, ['--help']);
  if (probe === null) {
    warn('the binary downloaded but would not run on this machine');
    info('Nothing was written to .env. Install whisper.cpp another way and re-run.');
    return { skipped: true };
  }

  await updateEnvFile(ENV_PATH, {
    LOCAL_WHISPER_PATH: binary,
    LOCAL_WHISPER_MODEL: modelPath,
    TRANSCRIPTION_PROVIDER: 'local',
  });
  ok('transcription now runs locally');
  return { skipped: false, binary, model: modelPath };
}

// ---------------------------------------------------------------------------
// Ollama
// ---------------------------------------------------------------------------

async function ollamaModels(baseUrl) {
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const json = await res.json();
    return (json.models ?? []).map((m) => m.name).filter(Boolean);
  } catch {
    return null;
  }
}

function ollamaInstallHelp() {
  if (IS_WINDOWS) return 'winget install Ollama.Ollama';
  if (IS_MAC) return 'brew install ollama   (or download from https://ollama.com/download)';
  return 'curl -fsSL https://ollama.com/install.sh | sh';
}

async function setupOllama() {
  step('Local titles, hooks and clip judgement (Ollama)');

  const current = await readEnvFile(ENV_PATH);
  const baseUrl = (current.get('OLLAMA_BASE_URL') || 'http://127.0.0.1:11434').replace(/\/$/, '');

  let installed = await ollamaModels(baseUrl);
  if (installed === null) {
    warn(`nothing is answering at ${baseUrl}`);
    info(`Install Ollama with:  ${ollamaInstallHelp()}`);
    if (IS_WINDOWS || IS_MAC) info('It runs in the background once installed.');
    else info('Then start it with:  ollama serve');
    console.log();
    await ask('Press Enter once Ollama is running', '');
    installed = await ollamaModels(baseUrl);
    if (installed === null) {
      warn('still no answer — skipping the local LLM for now');
      info('Titles and hooks will use the built-in heuristics until you re-run this.');
      return { skipped: true };
    }
  }
  ok(`Ollama is running at ${baseUrl}`);

  // Offer what is actually installed before suggesting a download: the list
  // comes from the machine, not from a hardcoded guess that may not exist.
  let model;
  if (installed.length) {
    console.log();
    info('Models already on this machine:');
    installed.forEach((m, i) => console.log(`    ${bold(String(i + 1) + '.')} ${m}`));
    console.log(`    ${bold(String(installed.length + 1) + '.')} download ${DEFAULT_OLLAMA_MODEL} ${dim('(good default)')}`);
    console.log();
    const pick = await ask(`Which one? ${dim('[1]')}`, '1');
    const idx = Number(pick) - 1;
    model = installed[idx] ?? DEFAULT_OLLAMA_MODEL;
  } else {
    info('No models installed yet.');
    model = await ask(`Which model should I pull? ${dim(`[${DEFAULT_OLLAMA_MODEL}]`)}`, DEFAULT_OLLAMA_MODEL);
  }

  if (!installed.includes(model)) {
    info(`Pulling ${model}. This downloads several GB the first time.`);
    if (!(await run('ollama', ['pull', model]))) {
      warn(`could not pull "${model}"`);
      info('Check the name at https://ollama.com/library, then run this again.');
      return { skipped: true };
    }
  }

  await updateEnvFile(ENV_PATH, { OLLAMA_MODEL: model, AI_PROVIDER: 'ollama' });
  ok(`titles, hooks and clip scoring now use ${model}`);
  return { skipped: false, model };
}

// ---------------------------------------------------------------------------

async function main() {
  console.log(`
  ${bold('ClipForge')} ${dim('- local AI setup')}
  ${dim('Runs transcription and text generation on this machine, offline.')}
`);

  const results = {};
  if (!FLAGS.llmOnly) results.whisper = await setupWhisper();
  if (!FLAGS.whisperOnly) results.ollama = await setupOllama();

  rl?.close();

  const live = Object.entries(results).filter(([, r]) => r && !r.skipped);
  console.log();
  if (!live.length) {
    console.log(`  ${bold('Nothing changed.')} ClipForge keeps working with its built-in engine.\n`);
    console.log(`  ${dim('Re-run any time:  npm run setup:ai')}\n`);
    return;
  }
  console.log(`  ${green(bold('Local AI is set up.'))}\n`);
  if (results.whisper && !results.whisper.skipped) console.log(`  ${dim(`transcription -> whisper.cpp, ${path.basename(results.whisper.model)}`)}`);
  if (results.ollama && !results.ollama.skipped) console.log(`  ${dim(`titles & scoring -> ${results.ollama.model}`)}`);
  console.log(`\n  ${dim('Check it with:  npm run doctor')}`);
  console.log(`  ${dim('Restart the app so it picks up the new .env.')}\n`);
}

main().catch((err) => {
  rl?.close();
  console.error(`\n${red('Local AI setup failed:')} ${err?.message ?? err}\n`);
  process.exit(1);
});
