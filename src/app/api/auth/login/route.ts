import { prisma } from '@/lib/db';
import { createSession, verifyPassword } from '@/lib/auth';
import { json, parseBody, publicRoute } from '@/lib/api';
import { checkRateLimit, clearRateLimit, recordRateLimitHit } from '@/lib/rate-limit';
import { loginSchema } from '@/lib/validation';
import { AppError } from '@/lib/errors';

export const runtime = 'nodejs';

export const POST = publicRoute(async ({ req }) => {
  const { email, password } = await parseBody(req, loginSchema);

  // Two independent budgets. The per-IP one (applied by `publicRoute`) is
  // loose so a shared address does not lock out a whole office; this per-account
  // one is tight, because guessing one account's password is the attack that
  // actually matters.
  const accountKey = `email:${email}`;
  const accountLimit = await checkRateLimit('authAccount', accountKey, { consume: false });
  if (!accountLimit.allowed) {
    throw new AppError(
      'rate_limited',
      `Too many sign-in attempts for that account. Try again in ${Math.ceil(accountLimit.retryAfterSec / 60)} minute(s).`,
      { details: { retryAfterSec: accountLimit.retryAfterSec }, action: 'Wait, or reset your password.' },
    );
  }

  const user = await prisma.user.findUnique({ where: { email } });

  // Always run a hash comparison, even when the user does not exist, so the
  // response time does not reveal which emails are registered.
  const valid = user
    ? await verifyPassword(password, user.passwordHash)
    : await verifyPassword(password, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidiu');

  if (!user || !valid) {
    // Only failures are charged against the account's budget.
    await recordRateLimitHit('authAccount', accountKey);
    throw new AppError('unauthorized', 'That email and password do not match.', {
      action: 'Check your details and try again.',
    });
  }

  // A successful sign-in clears the failure history, so a user who mistyped
  // twice before getting it right is not left near the limit.
  clearRateLimit('authAccount', accountKey);

  await createSession(user.id);

  return json({ user: { id: user.id, name: user.name, email: user.email, plan: user.plan } });
}, { rateLimit: 'auth' });
