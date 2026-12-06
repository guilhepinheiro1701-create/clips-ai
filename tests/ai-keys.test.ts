/** Claude / ChatGPT keys set in Settings: stored sealed, used by the providers, never shown. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rows = vi.hoisted(() => new Map<string, string>());
vi.mock('@/lib/db', () => ({
  prisma: {
    appSetting: {
      findMany: vi.fn(async ({ where }: { where: { key: { in?: string[]; startsWith?: string } } }) =>
        [...rows]
          .filter(([k]) => (where.key.in ? where.key.in.includes(k) : k.startsWith(where.key.startsWith ?? '')))
          .map(([key, value]) => ({ key, value })),
      ),
      upsert: vi.fn(async ({ where, create }: { where: { key: string }; create: { value: string } }) => rows.set(where.key, create.value)),
      deleteMany: vi.fn(async ({ where }: { where: { key: string } }) => rows.delete(where.key)),
    },
  },
}));

import { resetEnvCache } from '@/lib/env';
import { apiKey, apiModel, keyStatus, openKey, resetKeyCache, saveHosted, sealKey } from '@/ai/keys';
import { currentEngine, resetEngineCache, setEngine } from '@/ai/engine';
import { AnthropicProvider } from '@/ai/providers/anthropic';
import { resolveAIProvider } from '@/ai/registry';

beforeEach(() => {
  rows.clear();
  process.env.AUTH_SECRET = 'a-test-secret-that-is-long-enough-123456';
  delete process.env.ANTHROPIC_API_KEY;
  process.env.AI_PROVIDER = 'ollama';
  process.env.OLLAMA_MODEL = 'small';
  resetEnvCache();
  resetKeyCache();
  resetEngineCache();
});

afterEach(() => {
  delete process.env.AI_PROVIDER;
  delete process.env.OLLAMA_MODEL;
  resetEnvCache();
});

describe('a key saved in Settings', () => {
  it('is stored sealed, and opens only with the same AUTH_SECRET', () => {
    const sealed = sealKey('sk-ant-secret');
    expect(sealed).not.toContain('sk-ant-secret');
    expect(openKey(sealed)).toBe('sk-ant-secret');
    process.env.AUTH_SECRET = 'another-secret-entirely-and-long-enough-9876';
    resetEnvCache();
    expect(openKey(sealed)).toBeNull();
  });

  it('is what the provider uses, and Settings only learns that it is there', async () => {
    expect(new AnthropicProvider().isConfigured()).toBe(false);
    await saveHosted('anthropic', { key: 'sk-ant-secret', model: 'claude-sonnet-5-5' });
    expect([...rows.values()].some((v) => v.includes('sk-ant-secret'))).toBe(false);
    expect(apiKey('anthropic')).toBe('sk-ant-secret');
    expect(apiModel('anthropic')).toBe('claude-sonnet-5-5');
    expect(new AnthropicProvider().isConfigured()).toBe(true);
    expect(keyStatus('anthropic')).toEqual({ set: true, from: 'settings', model: 'claude-sonnet-5-5' });
    expect(JSON.stringify(keyStatus('anthropic'))).not.toContain('sk-ant');

    await saveHosted('anthropic', { key: '' });
    expect(keyStatus('anthropic').set).toBe(false);
  });
});

describe('choosing Claude as the AI', () => {
  it('takes over from Ollama once it has a key, and not before', async () => {
    await setEngine('anthropic');
    expect(currentEngine()).toBe('main');
    expect(resolveAIProvider().provider.id).toBe('ollama');

    await saveHosted('anthropic', { key: 'sk-ant-secret' });
    expect(currentEngine()).toBe('anthropic');
    expect(resolveAIProvider().provider.id).toBe('anthropic');
  });
});
