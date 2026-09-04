/**
 * Vitest global setup.
 *
 * Loads .env so that modules reading `env` work the same way they do under
 * Next.js, then fills in safe defaults for anything a checkout might be
 * missing — tests must run on a fresh clone without hand-editing files.
 */
import { config } from 'dotenv';
import path from 'node:path';

config({ path: path.resolve(process.cwd(), '.env') });

// NODE_ENV is typed read-only; assign through the index signature.
(process.env as Record<string, string | undefined>).NODE_ENV ||= 'test';
process.env.AUTH_SECRET ||= 'test-secret-that-is-definitely-long-enough-32';
process.env.DATABASE_URL ||= 'postgresql://clips:clips@127.0.0.1:5432/clipsai?schema=public';
process.env.STORAGE_LOCAL_DIR ||= './storage';
// Tests must never reach a paid API, whatever the developer has in .env.
process.env.OPENAI_API_KEY = '';
process.env.ANTHROPIC_API_KEY = '';
process.env.DEEPGRAM_API_KEY = '';
process.env.LOCAL_WHISPER_PATH = '';
process.env.RATE_LIMIT_ENABLED = 'false';
