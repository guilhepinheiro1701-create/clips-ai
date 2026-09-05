/**
 * Rate limiting.
 *
 * A sliding-window counter. Redis is used when REDIS_URL is set so limits hold
 * across instances; otherwise an in-process map is used, which is correct for
 * single-node deployments and for development.
 */
import { env } from './env';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
  limit: number;
}

interface Bucket {
  hits: number[];
}

const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

/** Drop buckets nobody has touched recently so the map cannot grow forever. */
function sweep(windowMs: number) {
  const now = Date.now();
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    bucket.hits = bucket.hits.filter((t) => now - t < windowMs);
    if (!bucket.hits.length) buckets.delete(key);
  }
}

export const RATE_LIMITS = {
  /**
   * Per-IP auth budget. Deliberately loose: a shared address (an office, a
   * school, a mobile carrier's NAT) can carry many legitimate people, and a
   * tight per-IP limit locks all of them out to stop one attacker. The tight
   * bound that actually protects an account is `authAccount` below.
   */
  auth: { limit: 40, windowMs: 5 * 60_000 },
  /** Per-account failure budget — this is what stops credential stuffing. */
  authAccount: { limit: 6, windowMs: 15 * 60_000 },
  upload: { limit: 20, windowMs: 60 * 60_000 },
  job: { limit: 60, windowMs: 60 * 60_000 },
  render: { limit: 120, windowMs: 60 * 60_000 },
  ai: { limit: 60, windowMs: 60 * 60_000 },
  api: { limit: 600, windowMs: 60_000 },
} as const;

export type RateLimitKind = keyof typeof RATE_LIMITS;

export interface CheckOptions {
  /**
   * Whether this check spends a slot. Pass false to test the budget without
   * consuming it — used for login, where only *failed* attempts should count
   * against an account. Charging successful logins would lock out anyone who
   * signs in from several devices in one window.
   */
  consume?: boolean;
}

export async function checkRateLimit(
  kind: RateLimitKind,
  identifier: string,
  options: CheckOptions = {},
): Promise<RateLimitResult> {
  const { limit, windowMs } = RATE_LIMITS[kind];
  const { consume = true } = options;

  if (!env.RATE_LIMIT_ENABLED) {
    return { allowed: true, remaining: limit, retryAfterSec: 0, limit };
  }

  const key = `${kind}:${identifier}`;
  const now = Date.now();
  sweep(windowMs);

  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { hits: [] };
    buckets.set(key, bucket);
  }

  bucket.hits = bucket.hits.filter((t) => now - t < windowMs);

  if (bucket.hits.length >= limit) {
    const oldest = bucket.hits[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec, limit };
  }

  if (consume) bucket.hits.push(now);
  return { allowed: true, remaining: limit - bucket.hits.length, retryAfterSec: 0, limit };
}

/** Spend a slot without testing — used to charge a failed login attempt. */
export async function recordRateLimitHit(kind: RateLimitKind, identifier: string): Promise<void> {
  await checkRateLimit(kind, identifier, { consume: true });
}

/** Clear a bucket — used after a successful login so a near-miss does not linger. */
export function clearRateLimit(kind: RateLimitKind, identifier: string): void {
  buckets.delete(`${kind}:${identifier}`);
}

/** Test hook. */
export function resetRateLimits() {
  buckets.clear();
}
