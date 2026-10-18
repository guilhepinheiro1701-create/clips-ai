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
 *
 * It reads the graphics card first. With an NVIDIA card it fetches the CUDA
 * build of whisper.cpp, picks the vision model and context window that fit
 * the card's memory whole (a model spilling onto the CPU is several times
 * slower than a smaller one on the GPU), tunes Ollama's own settings on
 * Windows, and checks at the end that the model really sits on the GPU.
 *
 *   --auto   no questions: the best choice for this machine (setup-ai.bat)
 */
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { chmod, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { bold, dim, cyan, green, red, step, ok, warn, info, bail, humanBytes } from './lib/ui.mjs';
import { readEnvFile, updateEnvFile } from './lib/env-file.mjs';
import { gpuShareFromPs, parseNvidiaSmi, pickWhisperAsset, recommendOllama, silentWav, whisperUsedGpu } from './lib/gpu.mjs';
import { writeFile } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = path.join(ROOT, '.env');
const AI_DIR = path.join(ROOT, '.local-ai');
const IS_WINDOWS = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

const args = new Set(process.argv.slice(2));
const AUTO = args.has('--auto');
const FLAGS = {
  yes: AUTO || args.has('--yes') || args.has('-y'),
  auto: AUTO,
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

/** Filled in by main(): the NVIDIA card, if there is one. */
let GPU = null;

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
/** Run without a shell (paths with spaces), keep everything it printed. */
function runCapture(command, cmdArgs, timeout = 180_000) {
  const res = spawnSync(command, cmdArgs, { cwd: ROOT, encoding: 'utf8', timeout, windowsHide: true });
  return { ok: !res.error && res.status === 0, out: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

function detectGpu() {
  const res = runCapture('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'], 20_000);
  return res.ok ? parseNvidiaSmi(res.out) : null;
}

/**
 * The newest whisper.cpp release that has the asset this machine wants (the
 * CUDA build for an NVIDIA card). Releases come from GitHub's API; when that
 * is unreachable, the pinned tag's well-known asset names are tried.
 */
async function whisperRelease(wantGpu) {
  const platform = process.platform;
  const arch = process.arch;
  try {
    const res = await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=15', {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'clipforge-setup' },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const releases = await res.json();
      // First pass: a release with the build we want; second: any usable one.
      for (const pass of wantGpu ? [true, false] : [false]) {
        for (const r of releases) {
          if (r.draft || r.prerelease) continue;
          const asset = pickWhisperAsset(r.assets, { platform, arch, nvidia: pass });
          if (asset && asset.gpu === pass) {
            return { tag: r.tag_name, ...asset, url: `https://github.com/ggml-org/whisper.cpp/releases/download/${r.tag_name}/${asset.name}` };
          }
        }
      }
    }
  } catch {
    // Fall through to the pinned tag.
  }
  const name = WHISPER_ASSET[platform]?.[arch];
  if (!name) return null;
  return { tag: WHISPER_TAG, name, gpu: false, url: `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_TAG}/${name}` };
}

/**
 * The Silero VAD model, for whisper.cpp builds that take `--vad` (1.7.6+):
 * whisper then decodes only where someone speaks — on a stream, that skips
 * long stretches of game audio and music. Returns the path, or null.
 */
const VAD_MODEL = { file: 'ggml-silero-v5.1.2.bin', url: 'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin' };
async function ensureVad(binary) {
  const help = runCapture(binary, ['-h'], 20_000).out;
  if (!/--vad\b/.test(help) || !/--vad-model\b/.test(help)) {
    info('this whisper.cpp build has no VAD (skipping silence needs 1.7.6 or newer)');
    return null;
  }
  const dest = path.join(AI_DIR, 'models', VAD_MODEL.file);
  if (!existsSync(dest)) {
    try {
      await download(VAD_MODEL.url, dest, 'VAD model');
    } catch (err) {
      warn(`could not download the VAD model: ${err.message}`);
      return null;
    }
  }
  await updateEnvFile(ENV_PATH, { LOCAL_WHISPER_VAD_MODEL: dest, LOCAL_WHISPER_VAD: 'true' });
  ok('VAD on: only the parts with speech are transcribed');
  return dest;
}

/** Transcribe two seconds of silence: proves the binary, the model and (maybe) the GPU. */
function probeWhisper(binary, model) {
  const wav = path.join(AI_DIR, 'probe.wav');
  return writeFile(wav, silentWav(2)).then(() => {
    // No -np: the backend lines it prints at start are how the GPU shows up.
    const run = runCapture(binary, ['-m', model, '-f', wav, '-nt'], 240_000);
    return { ok: run.ok, gpu: run.ok && whisperUsedGpu(run.out), out: run.out };
  });
}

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
    if (GPU) {
      // Already set up — but on the CPU, with a card that could do it many times faster?
      info('Checking whether it uses the graphics card...');
      const probe = await probeWhisper(existingBin, existingModel);
      if (probe.gpu) {
        ok(`it already transcribes on the ${GPU.name}`);
        await ensureVad(existingBin);
        return { skipped: true };
      }
      warn(`it runs on the CPU; a CUDA build would use the ${GPU.name} and be many times faster`);
      if (!(await confirm('Switch to the GPU build?', true))) {
        await ensureVad(existingBin);
        return { skipped: true };
      }
    } else if (!(await confirm('Set it up again?', false))) {
      await ensureVad(existingBin);
      return { skipped: true };
    }
  }

  // --- the binary ---------------------------------------------------------
  let binary = null;
  let gpuBuild = false;

  const fetchBuild = async (release) => {
    info(`Downloading whisper.cpp ${release.tag} (${release.gpu ? 'CUDA build, for the NVIDIA card' : 'CPU build'}).`);
    const archive = path.join(AI_DIR, release.name);
    await download(release.url, archive, 'whisper.cpp');
    const into = path.join(AI_DIR, release.gpu ? 'whisper-cuda' : 'whisper');
    await rm(into, { recursive: true, force: true });
    if (!(await extract(archive, into))) throw new Error('could not unpack the archive');
    await rm(archive, { force: true });
    const found = await findWhisperBinary(into);
    if (found && !IS_WINDOWS) await chmod(found, 0o755);
    return found;
  };

  const release = await whisperRelease(Boolean(GPU));
  if (release) {
    try {
      binary = await fetchBuild(release);
      gpuBuild = release.gpu;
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
  info('Test run on two seconds of silence...');
  let probe = await probeWhisper(binary, modelPath);
  if (gpuBuild && !probe.ok) {
    // The CUDA build needs a recent NVIDIA driver; the CPU build always works.
    warn('the CUDA build would not run here (an old NVIDIA driver is the usual cause) — using the CPU build');
    info(probe.out.trim().split(/\r?\n/).slice(-3).join(' | '));
    const cpu = WHISPER_ASSET[process.platform]?.[process.arch];
    if (cpu) {
      try {
        binary = await fetchBuild({ tag: WHISPER_TAG, name: cpu, gpu: false, url: `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_TAG}/${cpu}` });
        gpuBuild = false;
        probe = await probeWhisper(binary, modelPath);
      } catch (err) {
        warn(`could not fetch the CPU build either: ${err.message}`);
      }
    }
  }
  if (!binary || !probe.ok) {
    warn('the binary downloaded but would not run on this machine');
    info('Nothing was written to .env. Install whisper.cpp another way and re-run.');
    return { skipped: true };
  }
  if (probe.gpu) ok(`whisper.cpp runs on the ${GPU?.name ?? 'GPU'}`);
  else if (GPU) warn('whisper.cpp runs, but on the CPU');
  else ok('whisper.cpp runs (CPU)');

  await updateEnvFile(ENV_PATH, {
    LOCAL_WHISPER_PATH: binary,
    LOCAL_WHISPER_MODEL: modelPath,
    TRANSCRIPTION_PROVIDER: 'local',
  });
  await ensureVad(binary);
  ok('transcription now runs locally');
  return { skipped: false, binary, model: modelPath, gpu: probe.gpu };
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

/** Where the Ollama desktop app lives on Windows, when it was installed for this user. */
function ollamaAppPath() {
  const base = process.env.LOCALAPPDATA;
  const candidates = [
    base && path.join(base, 'Programs', 'Ollama', 'ollama app.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Ollama', 'ollama app.exe'),
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

async function waitForOllama(baseUrl, seconds = 45) {
  for (let i = 0; i < seconds; i++) {
    if ((await ollamaModels(baseUrl)) !== null) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

/**
 * Ollama's own settings for an NVIDIA card on Windows: flash attention, and
 * an 8-bit context cache (half the memory, same answers). They are read when
 * Ollama starts, so they are saved for the user (setx) and Ollama is
 * restarted with them.
 */
async function tuneOllamaServer(baseUrl) {
  if (!IS_WINDOWS || !GPU) return;
  const wanted = { OLLAMA_FLASH_ATTENTION: '1', OLLAMA_KV_CACHE_TYPE: 'q8_0' };
  const missing = Object.entries(wanted).filter(([k, v]) => process.env[k] !== v);
  if (!missing.length) {
    ok('Ollama already runs with flash attention and an 8-bit context cache');
    return;
  }
  if (!(await confirm('Turn on flash attention and an 8-bit context cache in Ollama (needs an Ollama restart)?', true))) return;
  for (const [k, v] of missing) {
    if (!runCapture('setx', [k, v], 15_000).ok) warn(`could not save ${k}`);
  }
  ok('saved OLLAMA_FLASH_ATTENTION=1 and OLLAMA_KV_CACHE_TYPE=q8_0 for your user');

  const app = ollamaAppPath();
  if (!app) {
    warn('restart Ollama yourself (quit it from the tray icon and open it again) so it picks these up');
    return;
  }
  info('Restarting Ollama with the new settings...');
  // No shell here: "ollama app.exe" has a space in it.
  runCapture('taskkill', ['/F', '/IM', 'ollama app.exe'], 15_000);
  runCapture('taskkill', ['/F', '/IM', 'ollama.exe'], 15_000);
  await new Promise((r) => setTimeout(r, 2000));
  // setx only reaches programs started later; pass the values to this one directly.
  spawn(app, [], { detached: true, stdio: 'ignore', env: { ...process.env, ...wanted } }).unref();
  if (await waitForOllama(baseUrl)) ok('Ollama restarted');
  else warn('Ollama did not come back within 45 s — open it from the Start menu');
}

/**
 * Load the model the way ClipForge will (same window) and ask Ollama how much
 * of it sits in video memory.
 */
async function measureGpuShare(baseUrl, model, maxCtx) {
  try {
    await fetch(`${baseUrl}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, prompt: 'ok', stream: false, keep_alive: '5m', options: { num_ctx: maxCtx, num_predict: 1 } }),
      signal: AbortSignal.timeout(180_000),
    });
    const res = await fetch(`${baseUrl}/api/ps`, { signal: AbortSignal.timeout(5000) });
    return res.ok ? gpuShareFromPs(await res.json(), model) : null;
  } catch {
    return null;
  }
}

async function pullModel(model) {
  info(`Pulling ${model}. This downloads several GB the first time.`);
  return run('ollama', ['pull', model]);
}

async function setupOllama() {
  step('Local titles, hooks and clip judgement (Ollama)');

  const current = await readEnvFile(ENV_PATH);
  const baseUrl = (current.get('OLLAMA_BASE_URL') || 'http://127.0.0.1:11434').replace(/\/$/, '');

  let installed = await ollamaModels(baseUrl);
  if (installed === null && IS_WINDOWS && ollamaAppPath()) {
    info('Starting Ollama...');
    spawn(ollamaAppPath(), [], { detached: true, stdio: 'ignore' }).unref();
    if (await waitForOllama(baseUrl, 30)) installed = await ollamaModels(baseUrl);
  }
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

  await tuneOllamaServer(baseUrl);

  const rec = recommendOllama(GPU);
  info(`Best fit for this machine: ${rec.model} with a ${rec.maxCtx / 1024}k window — ${rec.why}.`);

  // Offer what is actually installed before suggesting a download: the list
  // comes from the machine, not from a hardcoded guess that may not exist.
  let model = rec.model;
  if (!FLAGS.auto && installed.length) {
    console.log();
    info('Models already on this machine:');
    installed.forEach((m, i) => console.log(`    ${bold(String(i + 1) + '.')} ${m}${m === rec.model ? dim(' (recommended)') : ''}`));
    const extra = installed.includes(rec.model) ? null : installed.length + 1;
    if (extra) console.log(`    ${bold(String(extra) + '.')} download ${rec.model} ${dim('(recommended for this machine)')}`);
    console.log();
    const fallbackPick = String(extra ?? installed.indexOf(rec.model) + 1);
    const pick = await ask(`Which one? ${dim(`[${fallbackPick}]`)}`, fallbackPick);
    model = installed[Number(pick) - 1] ?? rec.model;
  } else if (!FLAGS.auto) {
    info('No models installed yet.');
    model = await ask(`Which model should I pull? ${dim(`[${rec.model}]`)}`, rec.model);
  }

  if (!installed.includes(model)) {
    if (!(await pullModel(model))) {
      warn(`could not pull "${model}"`);
      info('Check the name at https://ollama.com/library, then run this again.');
      return { skipped: true };
    }
    const after = (await ollamaModels(baseUrl)) ?? [];
    if (!after.some((m) => m === model || m === `${model}:latest`)) {
      warn(`the download finished but Ollama does not list ${model}`);
      info('Quit Ollama from the tray icon, end every ollama.exe in Task Manager, open it again and re-run this.');
      return { skipped: true };
    }
  }

  // Does it fit? A model partly on the CPU is the slow case this is all about.
  if (GPU) {
    info(`Loading ${model} to see where it runs...`);
    let share = await measureGpuShare(baseUrl, model, rec.maxCtx);
    if (share !== null && share < 0.95 && rec.fallback && model === rec.model) {
      warn(`${model} is only ${Math.round(share * 100)}% on the GPU — trying the smaller ${rec.fallback}`);
      if (await pullModel(rec.fallback)) {
        model = rec.fallback;
        share = await measureGpuShare(baseUrl, model, rec.maxCtx);
      }
    }
    if (share === null) warn('could not read where the model runs (ollama ps shows it)');
    else if (share >= 0.95) ok(`${model} runs 100% on the ${GPU.name}`);
    else {
      warn(`${model} runs ${Math.round(share * 100)}% on the GPU, the rest on the CPU — every AI step will be slow`);
      info('Pick a smaller model, or close programs that use the GPU (games, OBS, browsers with many tabs).');
    }
  }

  await updateEnvFile(ENV_PATH, { OLLAMA_MODEL: model, AI_PROVIDER: 'ollama', OLLAMA_MAX_CTX: String(rec.maxCtx) });
  ok(`titles, hooks and clip scoring now use ${model}`);

  // A second, stronger model for the last word (OLLAMA_FINAL_MODEL).
  if (rec.final && rec.final !== model) {
    const current = (await readEnvFile(ENV_PATH)).get('OLLAMA_FINAL_MODEL');
    const answer = FLAGS.auto ? 'y' : await ask(`Also use ${rec.final} as ${rec.finalWhy}? ${dim('[Y/n]')}`, 'y');
    if (/^(y|s|$)/i.test(answer.trim())) {
      const have = installed.some((m) => m === rec.final || m === `${rec.final}:latest`);
      if (have || (await pullModel(rec.final))) {
        await updateEnvFile(ENV_PATH, { OLLAMA_FINAL_MODEL: rec.final });
        ok(`the finalists are ranked and titled by ${rec.final}`);
      } else {
        warn(`could not pull ${rec.final}; ${model} keeps doing the finals too`);
      }
    } else if (current) {
      info(`keeping OLLAMA_FINAL_MODEL=${current}`);
    }
  }
  return { skipped: false, model };
}

/** The GPU's video encoder for rendering clips: nothing to install, only to confirm. */
async function checkEncoder() {
  if (!GPU) return;
  step('Clip rendering on the graphics card (NVENC)');
  const current = await readEnvFile(ENV_PATH);
  const ffmpeg = current.get('FFMPEG_PATH') || 'ffmpeg';
  const res = runCapture(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=30:d=0.2', '-c:v', 'h264_nvenc', '-frames:v', '5', '-f', 'null', '-'], 30_000);
  await updateEnvFile(ENV_PATH, { RENDER_ENCODER: 'auto' });
  if (res.ok) ok(`ffmpeg encodes on the ${GPU.name} — clips render with NVENC`);
  else {
    warn('ffmpeg could not use NVENC; clips render on the CPU');
    info('A full ffmpeg build has it:  winget install Gyan.FFmpeg');
  }
}

// ---------------------------------------------------------------------------

async function main() {
  console.log(`
  ${bold('ClipForge')} ${dim('- local AI setup')}
  ${dim('Runs transcription and text generation on this machine, offline.')}
`);

  GPU = detectGpu();
  if (GPU) ok(`graphics card: ${GPU.name}, ${Math.round(GPU.vramMb / 1024)} GB${GPU.driver ? `, driver ${GPU.driver}` : ''}`);
  else info('No NVIDIA card found (nvidia-smi did not answer): everything is set up for the CPU.');
  if (FLAGS.auto) info('Automatic mode: the best choice for this machine at every step.');

  const results = {};
  if (!FLAGS.llmOnly) results.whisper = await setupWhisper();
  if (!FLAGS.whisperOnly) results.ollama = await setupOllama();
  if (!FLAGS.whisperOnly && !FLAGS.llmOnly) await checkEncoder();

  rl?.close();

  const live = Object.entries(results).filter(([, r]) => r && !r.skipped);
  console.log();
  if (!live.length) {
    console.log(`  ${bold('Nothing changed.')} ClipForge keeps working with its built-in engine.\n`);
    console.log(`  ${dim('Re-run any time:  npm run setup:ai')}\n`);
    return;
  }
  console.log(`  ${green(bold('Local AI is set up.'))}\n`);
  if (results.whisper && !results.whisper.skipped) console.log(`  ${dim(`transcription -> whisper.cpp, ${path.basename(results.whisper.model)}${results.whisper.gpu ? ', on the GPU' : ''}`)}`);
  if (results.ollama && !results.ollama.skipped) console.log(`  ${dim(`titles & scoring -> ${results.ollama.model}`)}`);
  console.log(`\n  ${dim('Check it with:  npm run doctor')}`);
  console.log(`  ${dim('Restart the app so it picks up the new .env.')}\n`);
}

main().catch((err) => {
  rl?.close();
  console.error(`\n${red('Local AI setup failed:')} ${err?.message ?? err}\n`);
  process.exit(1);
});
