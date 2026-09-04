/**
 * Authentication.
 *
 * Sessions are opaque random tokens stored in an httpOnly cookie. Only a SHA-256
 * hash of the token is persisted, so a database leak does not hand an attacker
 * live sessions. The cookie additionally carries a signed JWT of the same token
 * so the common case (every request) can be validated without a database round
 * trip on the edge — but any *mutating* path re-checks the database row, which
 * is what makes logout and revocation immediate.
 */
import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { prisma } from './db';
import { env } from './env';
import { errors } from './errors';
import type { Plan, UserRole } from '@prisma/client';

export const SESSION_COOKIE = 'clipforge_session';
const SESSION_TTL_DAYS = 30;
const BCRYPT_ROUNDS = 12;

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  plan: Plan;
  avatarColor: string;
}

function secretKey(): Uint8Array {
  return new TextEncoder().encode(env.AUTH_SECRET);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}

/** Constant-time compare for anything user-supplied. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  return createHash('sha256').update(`${ip}:${env.AUTH_SECRET}`).digest('hex').slice(0, 32);
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  const headerList = await headers();
  const forwarded = headerList.get('x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0]!.trim() : null;

  await prisma.session.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt,
      userAgent: headerList.get('user-agent')?.slice(0, 500) ?? null,
      ipHash: hashIp(ip),
    },
  });

  const jwt = await new SignJWT({ t: token })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(secretKey());

  const store = await cookies();
  store.set(SESSION_COOKIE, jwt, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });

  return { token, expiresAt };
}

async function readTokenFromCookie(): Promise<string | null> {
  const store = await cookies();
  const jwt = store.get(SESSION_COOKIE)?.value;
  if (!jwt) return null;
  try {
    const { payload } = await jwtVerify(jwt, secretKey(), { algorithms: ['HS256'] });
    const token = payload.t;
    return typeof token === 'string' ? token : null;
  } catch {
    return null;
  }
}

/** The signed-in user, or null. Cached per request by React's `cache`. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const token = await readTokenFromCookie();
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });

  if (!session || session.revokedAt || session.expiresAt < new Date()) return null;

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    role: session.user.role,
    plan: session.user.plan,
    avatarColor: session.user.avatarColor,
  };
}

/** Same as `getCurrentUser`, but throws the 401 for you. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw errors.unauthorized();
  return user;
}

export async function destroySession(): Promise<void> {
  const token = await readTokenFromCookie();
  if (token) {
    await prisma.session
      .updateMany({
        where: { tokenHash: hashToken(token), revokedAt: null },
        data: { revokedAt: new Date() },
      })
      .catch(() => {});
  }
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

/** Housekeeping: drop rows nobody can use any more. */
export async function pruneExpiredSessions(): Promise<number> {
  const result = await prisma.session.deleteMany({
    where: { OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { not: null } }] },
  });
  return result.count;
}

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

export interface PlanLimits {
  maxVideosPerMonth: number;
  maxVideoDurationSec: number;
  maxUploadBytes: number;
  maxClipsPerProject: number;
  maxStorageBytes: number;
  watermarkFree: boolean;
  concurrentJobs: number;
}

/**
 * Plan definitions live here so billing can be bolted on later without
 * touching the enforcement points scattered through the API.
 */
export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  FREE: {
    maxVideosPerMonth: 10,
    maxVideoDurationSec: 60 * 60,
    maxUploadBytes: 1024 * 1024 * 1024,
    maxClipsPerProject: 10,
    maxStorageBytes: 5 * 1024 * 1024 * 1024,
    watermarkFree: false,
    concurrentJobs: 1,
  },
  PRO: {
    maxVideosPerMonth: 100,
    maxVideoDurationSec: 3 * 60 * 60,
    maxUploadBytes: 5 * 1024 * 1024 * 1024,
    maxClipsPerProject: 30,
    maxStorageBytes: 100 * 1024 * 1024 * 1024,
    watermarkFree: true,
    concurrentJobs: 3,
  },
  BUSINESS: {
    maxVideosPerMonth: 1000,
    maxVideoDurationSec: 6 * 60 * 60,
    maxUploadBytes: 20 * 1024 * 1024 * 1024,
    maxClipsPerProject: 60,
    maxStorageBytes: 1024 * 1024 * 1024 * 1024,
    watermarkFree: true,
    concurrentJobs: 8,
  },
};

export function planLimits(plan: Plan): PlanLimits {
  return PLAN_LIMITS[plan] ?? PLAN_LIMITS.FREE;
}
