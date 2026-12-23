/** Questions to start with, from what is going on in the app right now. */
import 'server-only';
import { prisma } from '@/lib/db';

export async function suggestions(userId: string): Promise<string[]> {
  const [failed, review, published, viewx, answers] = await Promise.all([
    prisma.socialPost.count({ where: { userId, status: 'failed' } }),
    prisma.reviewItem.count({ where: { userId, status: 'pending' } }),
    prisma.socialPost.count({ where: { userId, status: 'published' } }),
    prisma.appSetting.count({ where: { key: { startsWith: 'viewx' } } }),
    prisma.claudeRequest.count({ where: { userId, status: { in: ['waiting', 'working'] } } }),
  ]);
  return [
    ...(published >= 5 ? ['Como foram as minhas views este mês?', 'O que os meus melhores vídeos têm em comum?'] : []),
    ...(failed ? [`Por que ${failed === 1 ? 'um post falhou' : `${failed} posts falharam`} e o que eu faço?`] : []),
    ...(viewx ? ['Vale a pena entrar em qual campanha da Viewx?'] : []),
    ...(review ? ['O que está esperando na revisão?'] : []),
    ...(answers ? ['Como está o meu pedido ao Claude?'] : []),
    'Monta um plano de posts para esta semana',
    'Me dá 5 ganchos fortes para cortes de futebol',
    'Pede ao Claude para fazer mais clipes',
  ].slice(0, 6);
}
