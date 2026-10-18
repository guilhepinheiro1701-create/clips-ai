/**
 * What the local AI setup needs to know about the graphics card, kept apart
 * from the script so it can be tested: reading nvidia-smi, choosing the
 * Ollama model and context window that fit the card, choosing the
 * whisper.cpp build, and telling a GPU whisper run from a CPU one.
 */

/**
 * `nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits`
 * → the first card, or null. VRAM is in MiB.
 */
export function parseNvidiaSmi(text) {
  const line = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !/^name\b/i.test(l));
  if (!line) return null;
  const [name, memory, driver] = line.split(',').map((s) => s.trim());
  const vramMb = Number(memory);
  if (!name || !Number.isFinite(vramMb) || vramMb <= 0) return null;
  return { vendor: 'nvidia', name, vramMb, driver: driver || null };
}

/**
 * The vision model (the AI "watches" streams, so it must see) and the context
 * window that fit entirely in video memory — a model that spills onto the CPU
 * is several times slower, which is worse than a smaller model on the GPU.
 *
 * Budget, roughly: Windows keeps ~0.7 GB of VRAM; qwen2.5vl:3b needs ~3.2 GB
 * plus ~0.5 GB of cache per 16k tokens, qwen2.5vl:7b ~6 GB plus ~0.9 GB, the
 * text-only qwen2.5:7b ~4.7 GB plus ~0.9 GB.
 *
 * `final`, when set, is a second model for the finals (OLLAMA_FINAL_MODEL).
 */
export function recommendOllama(gpu) {
  const vram = gpu?.vramMb ?? 0;
  if (vram >= 15_000) {
    return { model: 'qwen2.5vl:7b', maxCtx: 32768, fallback: 'qwen2.5vl:3b', why: `${Math.round(vram / 1024)} GB of VRAM holds the 7B model with a 32k window` };
  }
  if (vram >= 10_000) {
    return { model: 'qwen2.5vl:7b', maxCtx: 16384, fallback: 'qwen2.5vl:3b', why: `${Math.round(vram / 1024)} GB of VRAM holds the 7B model with a 16k window` };
  }
  if (vram >= 6_000) {
    return {
      model: 'qwen2.5vl:3b',
      maxCtx: 16384,
      fallback: null,
      why: `the 7B vision model does not fit in ${Math.round(vram / 1024)} GB next to Windows; the 3B one does, whole, with room for whisper`,
      // The finals (ranking a dozen clips, writing their titles) need no
      // images, and a text-only 7B fits once the 3B is swapped out.
      final: 'qwen2.5:7b',
      finalWhy: 'a stronger text model for the last word — it ranks the finalists and writes their titles, once per project',
    };
  }
  return { model: 'qwen2.5vl:3b', maxCtx: 8192, fallback: null, why: gpu ? 'a small card: the smallest vision model, with a short window' : 'no NVIDIA card found: the smallest vision model' };
}

/**
 * The whisper.cpp release asset for this machine: the CUDA 12 build for an
 * NVIDIA card on Windows (it carries its own CUDA DLLs), else the CPU build.
 * `assets` is a GitHub release's asset list.
 */
export function pickWhisperAsset(assets, { platform, arch, nvidia }) {
  const names = (assets ?? []).map((a) => a.name ?? a);
  const find = (re) => names.find((n) => re.test(n)) ?? null;
  if (platform === 'win32' && arch === 'x64') {
    if (nvidia) {
      const cuda = find(/^whisper-cublas-12[\d.]*-bin-x64\.zip$/) ?? find(/^whisper-cublas-[\d.]+-bin-x64\.zip$/);
      if (cuda) return { name: cuda, gpu: true };
    }
    const cpu = find(/^whisper-bin-x64\.zip$/);
    return cpu ? { name: cpu, gpu: false } : null;
  }
  if (platform === 'linux') {
    const cpu = find(new RegExp(`^whisper-bin-ubuntu-${arch === 'arm64' ? 'arm64' : 'x64'}\\.tar\\.gz$`));
    return cpu ? { name: cpu, gpu: false } : null;
  }
  return null;
}

/** Whether a whisper.cpp run's log says it used the graphics card. */
export function whisperUsedGpu(log) {
  const text = String(log ?? '');
  if (/use gpu\s*=\s*0/i.test(text)) return false;
  return /ggml_cuda_init: found [1-9]|using CUDA\d* backend|CUDA0|ggml_vulkan: Found [1-9]|using Vulkan/i.test(text);
}

/** A tiny silent 16 kHz mono WAV, to prove a whisper binary runs end to end. */
export function silentWav(seconds = 2) {
  const rate = 16000;
  const samples = rate * seconds;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  return buf;
}

/** How much of a loaded model Ollama keeps in VRAM (0-1), from /api/ps. */
export function gpuShareFromPs(json, model) {
  const want = model.includes(':') ? model : `${model}:latest`;
  const m = (json?.models ?? []).find((x) => x.name === want || x.model === want || x.name === model);
  if (!m?.size) return null;
  return Math.max(0, Math.min(1, (m.size_vram ?? 0) / m.size));
}
