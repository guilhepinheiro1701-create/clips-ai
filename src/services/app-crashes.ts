/**
 * What brought the phone app down. The app writes the reason down as it dies
 * and sends it here at its next start, so a crash on the owner's phone can be
 * read (and fixed) without the phone. The last ones are kept, newest first.
 */
import 'server-only';
import { z } from 'zod';
import { prisma } from '@/lib/db';

const KEY = 'app:crashes:';
const KEEP = 40;

export const crashReport = z.object({
  id: z.string().max(80),
  /** When it happened, by the phone's clock. */
  at: z.string().datetime(),
  /** crash (Kotlin), native, frozen, memory, system, or caught: an error the app survived. */
  kind: z.enum(['crash', 'native', 'frozen', 'memory', 'system', 'caught']),
  version: z.string().max(40),
  phone: z.string().max(120),
  android: z.string().max(40),
  /** The screen that was open. */
  screen: z.string().max(120).default(''),
  text: z.string().max(24_000),
});
export type CrashReport = z.infer<typeof crashReport>;

export async function appCrashes(userId: string): Promise<CrashReport[]> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY + userId } });
  const list = row ? z.array(crashReport).safeParse(JSON.parse(row.value)) : null;
  return list?.success ? list.data : [];
}

/** Adds reports, each once. */
export async function addCrashes(userId: string, fresh: CrashReport[]): Promise<number> {
  const before = await appCrashes(userId);
  const known = new Set(before.map((c) => c.id));
  const added = fresh.filter((c, i) => !known.has(c.id) && fresh.findIndex((x) => x.id === c.id) === i);
  if (added.length === 0) return 0;
  const value = JSON.stringify([...added, ...before].sort((a, b) => b.at.localeCompare(a.at)).slice(0, KEEP));
  await prisma.appSetting.upsert({ where: { key: KEY + userId }, create: { key: KEY + userId, value }, update: { value } });
  return added.length;
}
