import { beforeEach, describe, expect, it, vi } from 'vitest';

const rows = new Map<string, string>();
vi.mock('@/lib/db', () => ({
  prisma: {
    appSetting: {
      findUnique: async ({ where }: { where: { key: string } }) => (rows.has(where.key) ? { value: rows.get(where.key) } : null),
      upsert: async ({ where, update }: { where: { key: string }; update: { value: string } }) => void rows.set(where.key, update.value),
    },
  },
}));

import { addCrashes, appCrashes, crashReport, type CrashReport } from '@/services/app-crashes';

const crash = (n: number): CrashReport => ({ id: `c${n}`, at: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(), kind: 'crash', version: '1.14.0', phone: 'SM-S948B', android: '17', screen: 'home', text: 'java.lang.IllegalStateException' });

describe('crashes of the phone app', () => {
  beforeEach(() => rows.clear());

  it('keeps each once, newest first, apart for each account', async () => {
    expect(await addCrashes('a', [crash(1), crash(3), crash(3)])).toBe(2);
    expect(await addCrashes('a', [crash(3), crash(2)])).toBe(1);
    expect((await appCrashes('a')).map((c) => c.id)).toEqual(['c3', 'c2', 'c1']);
    expect(await appCrashes('b')).toEqual([]);
  });
  it('keeps the last forty', async () => {
    for (let i = 0; i < 3; i++) await addCrashes('a', Array.from({ length: 20 }, (_, n) => crash(i * 20 + n)));
    const kept = await appCrashes('a');
    expect(kept).toHaveLength(40);
    expect(kept[0]!.id).toBe('c59');
  });
  it('reads as empty what was damaged, and refuses a kind nobody knows', async () => {
    rows.set('app:crashes:a', '[{"id":1}]');
    expect(await appCrashes('a')).toEqual([]);
    expect(crashReport.safeParse({ ...crash(1), kind: 'other' }).success).toBe(false);
  });
});
