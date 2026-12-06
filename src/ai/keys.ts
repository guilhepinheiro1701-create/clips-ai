/**
 * API keys and models for the hosted AI providers (Claude, ChatGPT) set in
 * Settings > AI server, kept next to what the environment says.
 *
 * A key typed in Settings is stored encrypted (AES-256-GCM, with a key
 * derived from AUTH_SECRET) and is never sent back to a browser. The
 * providers read the values cached here; refreshKeys() brings them up to date
 * from the database at most every few seconds. An environment key still works
 * and is used when Settings has none.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '@/lib/env';
import { prisma } from '@/lib/db';

export type HostedProvider = 'anthropic' | 'openai';

const KEY_OF = (p: HostedProvider) => `apiKey:${p}`;
const MODEL_OF = (p: HostedProvider) => `apiModel:${p}`;
const TTL_MS = 5_000;

const cache: Record<string, string> = {};
let readAt = 0;
let reading: Promise<void> | null = null;

function secret(): Buffer {
  return createHash('sha256').update(`${env.AUTH_SECRET}\u0000clipforge-ai-keys`).digest();
}

export function sealKey(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

export function openKey(sealed: string): string | null {
  const [v, iv, tag, data] = sealed.split(':');
  if (v !== 'v1' || !iv || !tag || !data) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', secret(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    // AUTH_SECRET changed: the key has to be typed again.
    return null;
  }
}

export function refreshKeys(): Promise<void> {
  if (Date.now() - readAt < TTL_MS) return Promise.resolve();
  reading ??= prisma.appSetting
    .findMany({ where: { key: { startsWith: 'api' } } })
    .then((rows) => {
      for (const k of Object.keys(cache)) delete cache[k];
      for (const row of rows) {
        if (row.key.startsWith('apiKey:')) {
          const plain = openKey(row.value);
          if (plain) cache[row.key] = plain;
        } else if (row.key.startsWith('apiModel:')) {
          cache[row.key] = row.value;
        }
      }
      readAt = Date.now();
    })
    .catch(() => {})
    .finally(() => {
      reading = null;
    });
  return reading;
}

export function apiKey(p: HostedProvider): string {
  return cache[KEY_OF(p)] || (p === 'anthropic' ? env.ANTHROPIC_API_KEY : env.OPENAI_API_KEY);
}

export function apiModel(p: HostedProvider): string {
  return cache[MODEL_OF(p)] || (p === 'anthropic' ? env.ANTHROPIC_TEXT_MODEL : env.OPENAI_TEXT_MODEL);
}

/** What Settings may show: whether a key is there and where it came from, never the key. */
export function keyStatus(p: HostedProvider): { set: boolean; from: 'settings' | 'environment' | null; model: string } {
  const fromSettings = Boolean(cache[KEY_OF(p)]);
  const fromEnv = Boolean(p === 'anthropic' ? env.ANTHROPIC_API_KEY : env.OPENAI_API_KEY);
  return { set: fromSettings || fromEnv, from: fromSettings ? 'settings' : fromEnv ? 'environment' : null, model: apiModel(p) };
}

/** Save a key (empty removes it) and/or a model (empty goes back to the default). */
export async function saveHosted(p: HostedProvider, change: { key?: string; model?: string }): Promise<void> {
  const put = (key: string, value: string) =>
    prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  if (change.key !== undefined) {
    if (change.key) await put(KEY_OF(p), sealKey(change.key));
    else await prisma.appSetting.deleteMany({ where: { key: KEY_OF(p) } });
  }
  if (change.model !== undefined) {
    if (change.model) await put(MODEL_OF(p), change.model);
    else await prisma.appSetting.deleteMany({ where: { key: MODEL_OF(p) } });
  }
  readAt = 0;
  await refreshKeys();
}

/** Tests only. */
export function resetKeyCache() {
  for (const k of Object.keys(cache)) delete cache[k];
  readAt = 0;
  reading = null;
}
