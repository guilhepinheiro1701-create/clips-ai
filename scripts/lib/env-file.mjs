/**
 * Reading and rewriting .env, shared by the setup scripts.
 *
 * Duplicating this was the real risk: two subtly different regexes editing the
 * same file is how a setup script ends up writing a second DATABASE_URL below
 * the first one and leaving the user with a config that reads fine and does
 * the wrong thing.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

export function parseEnv(text) {
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    out.set(match[1], match[2].replace(/^["']|["']$/g, ''));
  }
  return out;
}

export function setEnvValue(text, key, value) {
  const line = `${key}="${value}"`;
  const pattern = new RegExp(`^\\s*${key}\\s*=.*$`, 'm');
  return pattern.test(text) ? text.replace(pattern, line) : `${text.trimEnd()}\n${line}\n`;
}

/** Apply a set of key/value updates to .env in one read-modify-write. */
export async function updateEnvFile(envPath, updates) {
  let text = existsSync(envPath) ? await readFile(envPath, 'utf8') : '';
  for (const [key, value] of Object.entries(updates)) {
    text = setEnvValue(text, key, value);
  }
  await writeFile(envPath, text);
  return parseEnv(text);
}

export async function readEnvFile(envPath) {
  if (!existsSync(envPath)) return new Map();
  return parseEnv(await readFile(envPath, 'utf8'));
}
