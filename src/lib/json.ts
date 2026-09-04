/**
 * Prisma JSON column helpers.
 *
 * Prisma types JSON columns as `JsonValue`, which does not structurally match
 * our domain interfaces even when the stored shape is correct. These two
 * helpers keep the necessary casts in one reviewed place instead of scattering
 * `as unknown as` through the services.
 */
import type { Prisma } from '@prisma/client';

/** Read a JSON column as a domain type. Returns `undefined` when null/absent. */
export function fromJson<T>(value: unknown): T | undefined {
  if (value === null || value === undefined) return undefined;
  return value as T;
}

/** Read a JSON column as a domain type, with a fallback. */
export function fromJsonOr<T>(value: unknown, fallback: T): T {
  return (value ?? fallback) as T;
}

/** Write a domain value into a JSON column. */
export function toJson<T>(value: T): Prisma.InputJsonValue {
  return value as unknown as Prisma.InputJsonValue;
}

/** Write a nullable domain value into a nullable JSON column. */
export function toJsonOrUndefined<T>(value: T | null | undefined): Prisma.InputJsonValue | undefined {
  return value === null || value === undefined ? undefined : (value as unknown as Prisma.InputJsonValue);
}
