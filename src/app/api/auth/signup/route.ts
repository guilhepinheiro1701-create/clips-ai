import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { createSession, hashPassword } from '@/lib/auth';
import { json, parseBody, publicRoute } from '@/lib/api';
import { signupSchema } from '@/lib/validation';
import { errors } from '@/lib/errors';
import { seedUserDefaults } from '@/services/onboarding';

export const runtime = 'nodejs';

export const POST = publicRoute(async ({ req }) => {
  const { name, email, password } = await parseBody(req, signupSchema);

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw errors.conflict('An account with that email already exists. Try signing in instead.');
  }

  const passwordHash = await hashPassword(password);
  const palette = ['#7c5cff', '#22d3ee', '#f472b6', '#4ade80', '#facc15', '#fb923c'];

  const user = await prisma.user.create({
    data: {
      name,
      email,
      passwordHash,
      avatarColor: palette[Math.floor(Math.random() * palette.length)],
      settings: { create: {} },
    },
  });

  await seedUserDefaults(user.id);
  await createSession(user.id);

  return json(
    { user: { id: user.id, name: user.name, email: user.email, plan: user.plan } },
    { status: 201 },
  );
}, { rateLimit: 'auth' });
