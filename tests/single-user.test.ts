/** SINGLE_USER: no sign-in, every visitor is the one local owner. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCache } from '@/lib/env';

const db = vi.hoisted(() => {
  let next = 0;
  const users = new Map<string, { id: string; email: string; name: string; role: 'USER'; avatarColor: string; passwordHash: string }>();
  return {
    users,
    prisma: {
      user: {
        upsert: vi.fn(async ({ where, create }: { where: { email: string }; create: { email: string; name: string; passwordHash: string } }) => {
          const found = [...users.values()].find((u) => u.email === where.email);
          if (found) return found;
          const user = { id: `u${++next}`, role: 'USER' as const, avatarColor: '#000', ...create };
          users.set(user.id, user);
          return user;
        }),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => users.get(where.id) ?? null),
      },
      session: { findUnique: vi.fn(async () => null) },
    },
  };
});

vi.mock('@/lib/db', () => ({ prisma: db.prisma }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

import { getCurrentUser, verifyPassword } from '@/lib/auth';

beforeEach(() => {
  process.env.SINGLE_USER = 'true';
  resetEnvCache();
});

afterEach(() => {
  delete process.env.SINGLE_USER;
  resetEnvCache();
});

describe('SINGLE_USER', () => {
  it('is off by default: no cookie means no user', async () => {
    delete process.env.SINGLE_USER;
    resetEnvCache();
    expect(await getCurrentUser()).toBeNull();
  });

  it('returns the same local owner every time, without a cookie', async () => {
    const first = await getCurrentUser();
    const second = await getCurrentUser();
    expect(first).toMatchObject({ email: 'owner@clipforge.local' });
    expect(second?.id).toBe(first?.id);
    expect(db.users.size).toBe(1);
  });

  it('makes the owner again if it was deleted', async () => {
    const first = await getCurrentUser();
    db.users.clear();
    const again = await getCurrentUser();
    expect(again?.email).toBe('owner@clipforge.local');
    expect(again?.id).not.toBe(first?.id);
  });

  it('gives the owner no password anyone can use', async () => {
    const owner = [...db.users.values()][0]!;
    expect(await verifyPassword('', owner.passwordHash)).toBe(false);
    expect(await verifyPassword('!', owner.passwordHash)).toBe(false);
  });
});
