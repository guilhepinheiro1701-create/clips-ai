/**
 * Which AI server the local model runs on (src/ai/engine.ts). Server-wide, so
 * only the owner of a single-user install or an admin may change it.
 */
import { z } from 'zod';
import { env } from '@/lib/env';
import { errors } from '@/lib/errors';
import { json, parseBody, route } from '@/lib/api';
import { altEngineConfigured, currentEngine, refreshEngine, setEngine } from '@/ai/engine';
import { resetCapabilitiesCache } from '@/ai/registry';
import type { SessionUser } from '@/lib/auth';

export const runtime = 'nodejs';

const bodySchema = z.object({ engine: z.enum(['main', 'alt']) });

function canChange(user: SessionUser): boolean {
  return env.SINGLE_USER || user.role === 'ADMIN';
}

function view(user: SessionUser) {
  return {
    available: altEngineConfigured(),
    canChange: canChange(user),
    engine: currentEngine(),
    options: [
      { id: 'main' as const, label: 'Ollama', model: env.OLLAMA_MODEL },
      { id: 'alt' as const, label: env.OLLAMA_ALT_LABEL || 'Second AI server', model: env.OLLAMA_ALT_MODEL },
    ],
  };
}

export const GET = route(async ({ user }) => {
  await refreshEngine();
  return json(view(user));
});

export const PATCH = route(async ({ req, user }) => {
  if (!canChange(user)) throw errors.forbidden('Only the owner can choose the AI server.');
  const { engine } = await parseBody(req, bodySchema);
  if (engine === 'alt' && !altEngineConfigured()) throw errors.validation('No second AI server is configured.');
  await setEngine(engine);
  resetCapabilitiesCache();
  return json(view(user));
});
