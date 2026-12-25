/** GET /api/rivals/research?q=&days=90&shorts=1: how wanted a subject is on YouTube in Brazil, and who holds it. */
import { json, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { research } from '@/rivals/service';
import { daysOf } from '../schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async ({ req, user }) => {
  const q = req.nextUrl.searchParams;
  const query = (q.get('q') ?? '').trim().slice(0, 100);
  if (query.length < 2) throw errors.validation('Escreva o assunto que quer pesquisar.');
  return json(await research(user.id, { query, days: q.get('days') ? daysOf(q) : 90, shorts: q.get('shorts') === '1' }));
});
