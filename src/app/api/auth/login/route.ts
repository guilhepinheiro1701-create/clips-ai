import { prisma } from '@/lib/db';
import { createSession, verifyPassword } from '@/lib/auth';
import { json, parseBody, publicRoute } from '@/lib/api';
import { loginSchema } from '@/lib/validation';
import { AppError } from '@/lib/errors';

export const runtime = 'nodejs';

export const POST = publicRoute(async ({ req }) => {
  const { email, password } = await parseBody(req, loginSchema);

  const user = await prisma.user.findUnique({ where: { email } });

  // Always run a hash comparison, even when the user does not exist, so the
  // response time does not reveal which emails are registered.
  const valid = user
    ? await verifyPassword(password, user.passwordHash)
    : await verifyPassword(password, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidiu');

  if (!user || !valid) {
    throw new AppError('unauthorized', 'That email and password do not match.', {
      action: 'Check your details and try again.',
    });
  }

  await createSession(user.id);

  return json({ user: { id: user.id, name: user.name, email: user.email, plan: user.plan } });
}, { rateLimit: 'auth' });
