/**
 * Which AI judges the clips (src/ai/engine.ts): the local Ollama (and its
 * model), a second Ollama-style server, or Claude / ChatGPT by API key
 * (src/ai/keys.ts). Server-wide, so only the owner of a single-user install
 * or an admin may change it. Keys go in, never out.
 */
import { z } from 'zod';
import { env } from '@/lib/env';
import { errors } from '@/lib/errors';
import { json, parseBody, route } from '@/lib/api';
import { AI_ENGINES, altEngineConfigured, currentEngine, mainModel, refreshEngine, setEngine, setMainModel } from '@/ai/engine';
import { keyStatus, saveHosted } from '@/ai/keys';
import { listOllamaModels } from '@/ai/providers/ollama';
import { resetCapabilitiesCache } from '@/ai/registry';
import type { SessionUser } from '@/lib/auth';

export const runtime = 'nodejs';

const hosted = z.object({
  /** A new key; '' removes the one saved in Settings. */
  key: z.string().trim().max(400).optional(),
  /** A model name; '' goes back to the default. */
  model: z.string().trim().max(120).optional(),
});

const bodySchema = z.object({
  engine: z.enum(AI_ENGINES as [string, ...string[]]).optional(),
  /** The main server's model, from those it has; '' = the configured default. */
  model: z.string().trim().max(200).optional(),
  anthropic: hosted.optional(),
  openai: hosted.optional(),
});

function canChange(user: SessionUser): boolean {
  return env.SINGLE_USER || user.role === 'ADMIN';
}

async function view(user: SessionUser) {
  const claude = keyStatus('anthropic');
  const chatgpt = keyStatus('openai');
  return {
    available: altEngineConfigured(),
    model: mainModel(),
    defaultModel: env.OLLAMA_MODEL,
    models: (await listOllamaModels()) ?? [],
    canChange: canChange(user),
    engine: currentEngine(),
    options: [
      { id: 'main' as const, label: 'Ollama (neste servidor)', model: mainModel(), ready: true },
      ...(altEngineConfigured()
        ? [{ id: 'alt' as const, label: env.OLLAMA_ALT_LABEL || 'Second AI server', model: env.OLLAMA_ALT_MODEL, ready: true }]
        : []),
      { id: 'anthropic' as const, label: 'Claude (com chave)', model: claude.model, ready: claude.set, keyFrom: claude.from },
      { id: 'openai' as const, label: 'ChatGPT (com chave)', model: chatgpt.model, ready: chatgpt.set, keyFrom: chatgpt.from },
    ],
  };
}

export const GET = route(async ({ user }) => {
  await refreshEngine();
  return json(await view(user));
});

export const PATCH = route(async ({ req, user }) => {
  if (!canChange(user)) throw errors.forbidden('Only the owner can choose the AI server.');
  const body = await parseBody(req, bodySchema);
  await refreshEngine();
  if (body.anthropic) await saveHosted('anthropic', body.anthropic);
  if (body.openai) await saveHosted('openai', body.openai);
  if (body.model !== undefined && body.model !== '') {
    const installed = await listOllamaModels();
    if (installed && !installed.includes(body.model)) throw errors.validation(`Ollama has no model "${body.model}".`);
  }
  if (body.model !== undefined) await setMainModel(body.model === env.OLLAMA_MODEL ? '' : body.model);
  if (body.engine) {
    const engine = body.engine as (typeof AI_ENGINES)[number];
    if (engine === 'alt' && !altEngineConfigured()) throw errors.validation('No second AI server is configured.');
    if ((engine === 'anthropic' || engine === 'openai') && !keyStatus(engine).set) {
      throw errors.validation(`Add an API key for ${engine === 'anthropic' ? 'Claude' : 'ChatGPT'} first.`);
    }
    await setEngine(engine);
  }
  resetCapabilitiesCache();
  return json(await view(user));
});
