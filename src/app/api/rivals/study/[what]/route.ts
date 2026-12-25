/**
 * GET /api/rivals/study/:what
 *   video?link=  transcript?link=  comments?link=&limit=   anybody's video
 *   covers?days=&rival=&limit=   the best covers, as pictures
 *   channels?q=   channels on a subject        moments?q=&limit=   where the owner's footage talks about it
 *   heat?days=    best weekday and time        brief?days=         what to clip next
 */
import { json, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { findChannels, findMoments, rivalBrief, rivalComments, rivalCovers, rivalHeat, rivalTranscript, studyVideo } from '@/rivals/study';
import { daysOf } from '../../schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export const GET = route<{ what: string }>(async ({ req, user, params }) => {
  const q = req.nextUrl.searchParams;
  const limit = (most: number, usual: number) => Math.min(most, Math.max(1, Math.round(Number(q.get('limit')) || usual)));
  const need = (name: string, ask: string) => { const v = (q.get(name) ?? '').trim().slice(0, 300); if (v.length < 2) throw errors.validation(ask); return v; };
  const link = () => { const v = need('link', 'Cole o link do vídeo.'); if (!/^https?:\/\//.test(v)) throw errors.validation('Cole o link do vídeo.'); return v; };
  switch (params.what) {
    case 'video': return json(await studyVideo(user.id, link()));
    case 'transcript': return json(await rivalTranscript(link()));
    case 'comments': return json(await rivalComments(link(), limit(100, 40)));
    case 'covers': return json(await rivalCovers(user.id, { days: daysOf(q), rivalId: q.get('rival') ?? undefined, limit: limit(12, 8) }));
    case 'channels': return json(await findChannels(user.id, need('q', 'Escreva o assunto dos canais.')));
    case 'moments': return json({ moments: await findMoments(user.id, need('q', 'Escreva o que procurar.').split(q.get('q')!.includes(',') ? ',' : /\s+/), limit(50, 15)) });
    case 'heat': return json(await rivalHeat(user.id, daysOf(q)));
    case 'brief': return json(await rivalBrief(user.id, daysOf(q)));
    default: throw errors.notFound('Page');
  }
});
