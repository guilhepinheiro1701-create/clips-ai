import { PrismaClient } from '@prisma/client';

/**
 * A single Prisma client per process.
 *
 * Next.js dev-mode hot reload re-evaluates modules on every change; without the
 * global cache each reload would open a fresh connection pool until Postgres
 * refused new connections.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

/** BigInt does not survive JSON.stringify; storage sizes come back as numbers. */
export function serializeBigInt<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? Number(v) : v)),
  ) as T;
}
