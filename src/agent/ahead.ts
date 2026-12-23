/**
 * What Lumi reads before the model says a word. A small model asked "why did
 * my views fall?" may answer from theory; with the owner's numbers already in
 * front of it, it explains them. The words of the question decide, so this
 * costs no thinking time either.
 */
import { fold } from './knowledge';

export interface Read { tool: string; args: Record<string, unknown> }

const MINE = /\b(meu|meus|minha|minhas|nosso|nossa|canal|conta|contas|eu|estou|tenho|posto|postei|fiz|foi|foram|esta|estao|ta)\b/;
const WRITE_FOR_ME = /\b(ideia|ideias|escrev\w*|cria|crie|sugir\w*|sugere|inventa|me da|gera|gere)\b.*\b(gancho|ganchos|titulo|titulos|legenda|legendas|roteiro|roteiros|descricao|nome|nomes)\b/;
const NETWORKS = ['youtube', 'tiktok', 'instagram', 'facebook'];

/** "semana" is 7 days, "3 meses" 90; a month when nothing is said. */
export function daysIn(q: string): number {
  const n = /(\d{1,3})\s*(dias?|semanas?|mes(?:es)?)/.exec(q);
  if (n) return Math.min(365, Number(n[1]) * (n[2]!.startsWith('d') ? 1 : n[2]!.startsWith('s') ? 7 : 30));
  return /\bsemana\b|ultimos dias|\bhoje\b|\bontem\b/.test(q) ? 7 : /\bano\b/.test(q) ? 365 : 30;
}

/** At most three readings for this message. `before` is the owner's previous one, for a short "e no TikTok?". */
export function readAhead(message: string, before = ''): Read[] {
  let q = fold(message);
  if (q.split(/\s+/).length <= 5 && before) q = `${fold(before)} ${q}`;
  if (WRITE_FOR_ME.test(q) || /\bclaude\b/.test(q)) return [];
  const last = fold(message);
  const platform = NETWORKS.find((n) => last.includes(n)) ?? NETWORKS.find((n) => q.includes(n));
  const on = platform ? { platform } : {};
  const days = daysIn(q);
  const mine = MINE.test(q);
  const out: Read[] = [];
  const add = (tool: string, args: Record<string, unknown> = {}) => { if (out.length < 3 && !out.some((r) => r.tool === tool && JSON.stringify(r.args) === JSON.stringify(args))) out.push({ tool, args }); };

  if (/favorit|\brenderiz/.test(q)) { add('list_clips', { limit: 6 }); return out; }
  if (/viewx|campanha|campeonato|ranking|premio/.test(q)) {
    if (/entrar|sair|vale a pena|qual|melhor|escolh/.test(q)) add('viewx_advice');
    if (/ganh|lucr|previs|faturar|receb|dinheiro|quanto/.test(q)) add('viewx_forecast', { days });
    if (/passou|ultrapass|subi|cresce|quem/.test(q)) add('viewx_gains', { days: 7 });
    if (/meta/.test(q)) add('viewx_goals');
    if (!out.length || /posicao|lugar|saldo|como (esta|estou|ta)/.test(q)) add('viewx_overview');
    return out;
  }
  if (/\bfalh|deu errado|nao (postou|saiu)/.test(q)) add('list_posts', { status: 'failed' });
  if (/revisao|revisar/.test(q)) add('list_review_items', { status: 'open' });
  if (/agendad|proximos posts|fila de post/.test(q)) add('list_posts', { status: 'scheduled' });
  if (/permiss|liberar metrica/.test(q)) add('get_analytics_access');
  if (/ganh|lucr|fatur|saldo|receb/.test(q) && mine && !/seguidor|inscrit|gancho|view/.test(q)) add('viewx_overview');
  if (/seguidor|inscrit|\bpublico\b|audiencia/.test(q) && mine) add('get_channel_analytics', { ...on, days: Math.min(days, 28) });

  const why = /em comum|padrao|funciona|estour|bomb|diferen|repet|aprend/.test(q);
  if (mine || platform) {
    if (/hora|horario|que dia|melhor dia/.test(q)) { add('compare_video_groups', { by: 'hour', ...on }); add('compare_video_groups', { by: 'weekday', ...on }); }
    if (/hashtag/.test(q)) add('compare_video_groups', { by: 'hashtag', ...on });
    if (/durac|segundos|tamanho|curto|longo/.test(q)) add('compare_video_groups', { by: 'duration', ...on });
    if (/pior|fracass|flop|ruim|ruins/.test(q)) add('list_video_analytics', { sort: 'against_usual', ascending: true, days: 90, limit: 6, ...on });
    if (/melhor|mais vist|\btop\b|recorde/.test(q) && !/hora|horario|dia/.test(q) || why) add('list_video_analytics', { sort: 'against_usual', days: 90, limit: 6, ...on });
    if (why) { add('compare_video_groups', { by: 'duration', ...on }); add('compare_video_groups', { by: 'moment_kind', ...on }); }
    if (/engaj|retenc|curtida|comentario|envio|compartilh/.test(q) && !out.length) add('list_video_analytics', { sort: /retenc/.test(q) ? 'avg_watch_pct' : 'engagement_pct', days: Math.max(30, days), limit: 6, ...on });
    if (/view|visualiza|metric|analytic|analis|desempenh|numero|resultado|cresc|cai(u|ram|ndo)|queda|relatorio/.test(q)) {
      if (platform) add('list_video_analytics', { sort: 'views', days, limit: 8, platform });
      add('get_metrics', { days });
      if (/analis|relatorio|por que|porque|cai(u|ram|ndo)|queda/.test(q)) add('list_video_analytics', { sort: 'against_usual', days: Math.max(30, days), limit: 6, ...on });
    }
    if (/plano|cronograma|calendario|estrategia|proximo passo|o que (eu )?(faco|fazer|posto)/.test(q)) { add('compare_video_groups', { by: 'hour', ...on }); add('list_video_analytics', { sort: 'against_usual', days: 90, limit: 5, ...on }); add('list_posts', { status: 'scheduled' }); }
  }
  if (/plano (de|da|para)|cronograma/.test(q) && !out.length) { add('compare_video_groups', { by: 'hour' }); add('list_video_analytics', { sort: 'against_usual', days: 90, limit: 5 }); }
  if (/resumo|situacao|novidade|como (esta|estao|ta|vai|anda)|pendente/.test(q) && !out.length) { add('get_dashboard'); add('get_metrics', { days: 7 }); }
  return out;
}

const ORDERS: Array<{ words: RegExp; tool: string; how: string }> = [
  { words: /\bclaude\b|\b(faz|faca|cria|crie|produz|corta|monta)\w*\b.*\b(clipes?|cortes?|videos?)\b/, tool: 'pedir_ao_claude', how: 'com titulo e pedido completo' },
  { words: /(posta|poste|postar|publica|publique|publicar|tenta|tentar|agenda|agende|agendar)\b.*(de novo|novamente|outra vez)|repost|reagend|refaz o post/, tool: 'retry_post', how: 'com post_id do post que falhou e schedule_at em ISO com -03:00; um post falho pode ir de novo' },
  { words: /\b(agenda|agende|agendar|posta|poste|postar|publica|publique|publicar)\b/, tool: 'schedule_review_item', how: 'com review_id de um clipe aprovado (list_review_items com status approved) e schedule_at' },
  { words: /favorit/, tool: 'favorite_clip', how: 'com clip_id (list_clips devolve os clipes, a melhor nota primeiro)' },
  { words: /\brenderiz/, tool: 'render_clip', how: 'com clip_id de list_clips' },
  { words: /\blembr|\banota\b|\bguarda\b|nao (se )?esquec/, tool: 'lembrar', how: 'com o fato em uma frase' },
  { words: /\bplano\b|cronograma/, tool: 'desenhar', how: 'com tipo plano e itens [tarefa, quando], com datas a partir de hoje' },
  { words: /\bdesenh|\bgrafico\b|\btabela\b/, tool: 'desenhar', how: 'com os números que leu' },
];
const QUESTION = /^(e |mas |entao |em |a |de )?(como|que|qual|quais|quando|quanto|quantos|quantas|por que|porque|o que|quem|onde|devo|posso|vale|sera)\b/;

/** What the owner told Lumi to do, when it is an order and not a question about one. */
export function orderIn(message: string): { tool: string; how: string } | null {
  // "Por que falhou? Posta de novo amanhã" holds a question and an order.
  for (const part of fold(message).split(/[?!.\n]+/).map((x) => x.trim()).filter(Boolean)) {
    if (QUESTION.test(part) || WRITE_FOR_ME.test(part)) continue;
    const o = ORDERS.find((x) => x.words.test(part));
    if (o) return { tool: o.tool, how: o.how };
  }
  return null;
}

/** Does the message also ask something, beside giving an order? */
export const asksToo = (message: string) => fold(message).split(/[?!.\n]+/).some((x) => QUESTION.test(x.trim())) || message.includes('?');
