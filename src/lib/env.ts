/**
 * Centralised, validated environment access.
 *
 * Every secret is read here and here only, on the server. Nothing in this file
 * may be imported from a client component — the `server-only` guard below turns
 * such an import into a build error.
 */
import 'server-only';
import { z } from 'zod';

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : v === 'true' || v === '1'));

const num = (def: number) =>
  z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v === '') return def;
      const n = Number(v);
      return Number.isFinite(n) ? n : def;
    });

const str = (def = '') =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined ? def : v));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  AUTH_SECRET: z
    .string()
    .min(32, 'AUTH_SECRET must be at least 32 characters — generate one with `openssl rand -base64 48`'),
  APP_URL: str('http://localhost:3000'),
  // Whether the session cookie needs HTTPS. Browsers drop a Secure cookie set
  // over plain HTTP anywhere but localhost, so signing in at
  // http://umbrel.local only works with this off.
  COOKIE_SECURE: bool(process.env.NODE_ENV === 'production'),
  // One owner and no sign-in: every visitor is that owner. Only for a host that
  // already guards the door, such as Umbrel's own login.
  SINGLE_USER: bool(false),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: str('./storage'),
  S3_ENDPOINT: str(),
  S3_REGION: str('us-east-1'),
  S3_BUCKET: str(),
  S3_ACCESS_KEY_ID: str(),
  S3_SECRET_ACCESS_KEY: str(),
  S3_FORCE_PATH_STYLE: bool(true),
  S3_PUBLIC_URL: str(),

  FFMPEG_PATH: str('ffmpeg'),
  FFPROBE_PATH: str('ffprobe'),
  // 0 = no limit (src/lib/limits.ts). These replace MAX_UPLOAD_BYTES and
  // MAX_VIDEO_DURATION_SEC, which are ignored: old .env files carry the 2 GiB /
  // 4 h values those had back when there were plans.
  UPLOAD_LIMIT_BYTES: num(0),
  SOURCE_LIMIT_SEC: num(0),
  RENDER_CONCURRENCY: num(2),
  // auto | libx264 | nvenc | amf | qsv | videotoolbox (src/video/encoder.ts).
  RENDER_ENCODER: str('auto'),
  // Output frame rate: auto keeps 60 fps for a 60 fps source, else 30.
  RENDER_FPS: z.enum(['auto', '30', '60']).default('auto'),
  PREVIEW_CODEC: z.enum(['h264', 'vp9']).default('h264'),
  PREVIEW_MAX_WIDTH: num(854),

  WORKER_MODE: z.enum(['inline', 'external', 'off']).default('inline'),
  WORKER_POLL_MS: num(1000),
  WORKER_CONCURRENCY: num(2),
  // One job at a time across both queues: no render while a video is being
  // processed, and the other way round. For a machine shared with other apps.
  WORKER_EXCLUSIVE: bool(false),
  JOB_STALE_MS: num(120_000),

  AI_PROVIDER: z.enum(['auto', 'openai', 'anthropic', 'ollama', 'heuristic']).default('auto'),
  OPENAI_API_KEY: str(),
  OPENAI_BASE_URL: str('https://api.openai.com/v1'),
  OPENAI_TEXT_MODEL: str('gpt-4o-mini'),
  ANTHROPIC_API_KEY: str(),
  ANTHROPIC_BASE_URL: str('https://api.anthropic.com'),
  ANTHROPIC_TEXT_MODEL: str('claude-opus-5-5'),
  // Local LLM through Ollama. OLLAMA_MODEL deliberately has no default: it is
  // what opts this provider in, so `auto` never picks a model that was never
  // pulled and an unconfigured machine keeps the heuristic behaviour.
  OLLAMA_BASE_URL: str('http://127.0.0.1:11434'),
  OLLAMA_MODEL: str(),
  // Optional second, stronger model for the last word: it compares the
  // finalists and writes their titles (a dozen clips, once per run), while
  // OLLAMA_MODEL screens every candidate. E.g. OLLAMA_MODEL=qwen2.5:3b and
  // OLLAMA_FINAL_MODEL=qwen2.5:7b. Empty = OLLAMA_MODEL does everything.
  OLLAMA_FINAL_MODEL: str(),
  OLLAMA_TIMEOUT_MS: num(300_000),
  // Smallest context window asked for; it only ever grows from here (see
  // ollama.ts — a new size makes Ollama reload the model).
  OLLAMA_NUM_CTX: num(8192),
  // Largest context window. Prompts are sized to it (briefs, transcript
  // chunks), and a 7B model's KV cache at 32k tokens pushes it off an 8 GB
  // card onto the CPU — many times slower.
  OLLAMA_MAX_CTX: num(16384),
  // Minutes the AI may spend watching a stream (liveliest stretches first).
  // 0 = watch all of it.
  AI_WATCH_BUDGET_MIN: num(10),
  // How long Ollama keeps the model loaded between calls. A run spends
  // minutes transcribing between AI steps; the 5-minute default unloads it.
  OLLAMA_KEEP_ALIVE: str('30m'),
  // Reasoning models (qwen3.5, gpt-oss) think before they answer, and the
  // thinking spends the reply's token budget. "false" turns it off; gpt-oss
  // takes low | medium | high instead. Empty = the model's own default.
  OLLAMA_THINK: z.enum(['', 'false', 'low', 'medium', 'high']).default(''),
  // Unload the model before whisper runs, to free video memory. Turn it off
  // when whisper runs on the CPU and other apps share this Ollama.
  OLLAMA_UNLOAD_FOR_WHISPER: bool(true),
  // Model layers to put on the graphics card. 0 = Ollama decides, and on a
  // small card it often leaves VRAM unused; a measured number can double the
  // speed. Too many and the model fails to load, so measure first.
  OLLAMA_NUM_GPU: num(0),
  // A second Ollama-style server the owner can switch to in Settings, e.g. a
  // bigger model on another machine. Both URL and model must be set to offer
  // it; OLLAMA_ALT_LABEL is the name shown for it.
  OLLAMA_ALT_BASE_URL: str(),
  OLLAMA_ALT_MODEL: str(),
  OLLAMA_ALT_LABEL: str(),
  // Its prompt window. A server that ignores num_ctx cuts longer prompts.
  OLLAMA_ALT_MAX_CTX: num(8192),

  TRANSCRIPTION_PROVIDER: z.enum(['auto', 'openai', 'deepgram', 'local', 'demo']).default('auto'),
  // When transcription fails. true: carry on with the demo script, marked as
  // degraded. false: the job fails, so no clip is made from invented words.
  TRANSCRIPTION_FALLBACK: bool(true),
  OPENAI_TRANSCRIBE_MODEL: str('whisper-1'),
  DEEPGRAM_API_KEY: str(),
  DEEPGRAM_MODEL: str('nova-2'),
  // Importing from YouTube and friends. Absent yt-dlp, platform links are
  // refused with an explanation instead of failing obscurely.
  YTDLP_PATH: str('yt-dlp'),
  // Where the cookies.txt added in Settings is kept (src/video/cookies.ts).
  // YouTube sometimes asks a home connection to prove it is not a bot; a
  // signed-in browser's cookies get past that. Empty = the option is hidden.
  YTDLP_COOKIES_FILE: str(),
  // Proxy for YouTube links only, e.g. http://10.21.0.1:8796 on Umbrel
  // (scripts/youtube-ipv6-proxy.mjs, which leaves over IPv6). Empty = direct.
  YTDLP_YOUTUBE_PROXY: str(),

  // Find faces rather than guessing the subject from detail and motion.
  FACE_DETECTION: bool(true),

  LOCAL_WHISPER_PATH: str(),
  LOCAL_WHISPER_MODEL: str(),
  // Silero VAD model for whisper.cpp >= 1.7.6: decode only where someone speaks.
  LOCAL_WHISPER_VAD_MODEL: str(),
  LOCAL_WHISPER_VAD: bool(true),
  // 0 means "use every core". whisper.cpp's own default is 4 whatever the
  // machine, which is the single biggest reason local transcription drags.
  LOCAL_WHISPER_THREADS: num(0),
  // 0 leaves whisper.cpp on its own defaults; 1 is greedy decoding, which is
  // roughly twice as fast and slightly less accurate.
  LOCAL_WHISPER_BEAM_SIZE: num(0),
  // No progress for this long means wedged, not slow.
  LOCAL_WHISPER_STALL_MS: num(10 * 60 * 1000),
  LOCAL_WHISPER_TIMEOUT_MS: num(6 * 60 * 60 * 1000),

  REDIS_URL: str(),
  RATE_LIMIT_ENABLED: bool(true),
  FORCE_DEMO_MODE: bool(false),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(
      `Invalid environment configuration:\n${issues}\n\nCopy .env.example to .env and fill in the required values.`,
    );
  }
  return parsed.data;
}

export function getEnv(): Env {
  if (!cached) cached = load();
  return cached;
}

/** Test hook: forget the memoised env so a changed process.env is re-read. */
export function resetEnvCache() {
  cached = null;
}

export const env = new Proxy({} as Env, {
  get: (_t, key: string) => getEnv()[key as keyof Env],
});
