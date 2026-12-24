/**
 * What Lumi reads before the model says a word. A small model asked "why did
 * my views fall?" may answer from theory; with the owner's numbers already in
 * front of it, it explains them. The words of the question decide, so this
 * costs no thinking time either.
 */
import { fold } from './knowledge';

export interface Read { tool: string; args: Record<string, unknown> }

const MINE = /\b(meu|meus|minha|minhas|nosso|nossa|canal|conta|contas|eu|estou|tenho|posto|postei|fiz|foi|foram|esta|estao|ta)\b/;
/** "Melhores vídeos do mês" is about the owner's videos though nothing says "meus". */
const THEIRS = /\b(melhor\w*|pior\w*|top|mais vist\w*)\b.*\b(videos?|clipes?|cortes?|posts?|publicac\w*)\b|\b(videos?|clipes?|cortes?|posts?|views|retencao|alcance|engajamento|resultados?|numeros)\b.*\b((d?est|ness?|d)[aeo] (mes|semana|ano)|n[ao] (mes|semana|ano)|ultim\w+|ontem|hoje|passad[ao])\b/;
const WRITE_FOR_ME = /\b(ideia|ideias|escrev\w*|cria|crie|sugir\w*|sugere|inventa|me da|gera|gere)\b.*\b(gancho|ganchos|titulo|titulos|legenda|legendas|roteiro|roteiros|descricao|nome|nomes)\b/;
const NETWORKS = ['youtube', 'tiktok', 'instagram', 'facebook'];

/** "semana" is 7 days, "3 meses" 90; a month when nothing is said. */
export function daysIn(q: string): number {
  const n = /(\d{1,3})\s*(dias?|semanas?|mes(?:es)?)/.exec(q);
  if (n) return Math.min(365, Number(n[1]) * (n[2]!.startsWith('d') ? 1 : n[2]!.startsWith('s') ? 7 : 30));
  return /\bsemana\b|ultimos dias|\bhoje\b|\bontem\b/.test(q) ? 7 : /\bano\b/.test(q) ? 365 : 30;
}

/** At most three readings for this message. `before` is the owner's previous one, for a short "e no TikTok?". */
export function readAhead(message: string, before = '', byRetention = false): Read[] {
  // The owner taught that retention is what counts: "best" then means best kept to the end.
  const best = (reads: Read[]) => (byRetention ? reads.map((r) => (r.tool === 'list_video_analytics' && r.args.sort === 'against_usual' && !r.args.ascending ? { ...r, args: { ...r.args, sort: 'avg_watch_pct' } } : r)) : reads);
  const alone = best(readFor(message, fold(message)));
  // Words that ask for nothing by themselves lean on the question before them.
  return !alone.length && before && message.trim().split(/\s+/).length <= 5 ? best(readFor(message, `${fold(before)} ${fold(message)}`)) : alone;
}

function readFor(message: string, q: string): Read[] {
  if (WRITE_FOR_ME.test(q) || /\bclaude\b/.test(q)) return [];
  const last = fold(message);
  const platform = NETWORKS.find((n) => last.includes(n)) ?? NETWORKS.find((n) => q.includes(n));
  // Networks side by side: the totals of all of them, not the videos of the first.
  if (NETWORKS.filter((n) => last.includes(n)).length > 1 || /\b(compar\w*|entre|cada|por|qual) (as |minhas |uma das )*redes?\b/.test(q)) return [{ tool: 'get_metrics', args: { days: Math.max(30, daysIn(q)) } }, { tool: 'list_video_analytics', args: { sort: 'against_usual', days: 30, limit: 6 } }];
  const on = platform ? { platform } : {};
  const days = daysIn(q);
  const mine = MINE.test(q) || THEIRS.test(q);
  // A month asked for is a month read; without one, 90 days show more.
  const span = /\b(mes|semana|ano|dias?|hoje|ontem)\b/.test(q) ? Math.max(30, days) : 90;
  const out: Read[] = [];
  const add = (tool: string, args: Record<string, unknown> = {}) => { if (out.length < 3 && !out.some((r) => r.tool === tool && JSON.stringify(r.args) === JSON.stringify(args))) out.push({ tool, args }); };

  if (/favorit|\brenderiz/.test(q)) { add('list_clips', { limit: 6 }); return out; }
  if (/viewx|campanha|campeonato|ranking|premio/.test(q)) {
    if (/divid|divis|distribu|foc(o|ar)|onde (eu )?(coloc|ponho|por|post)/.test(q)) add('viewx_best_split');
    const rival = /@([\w.]{2,40})/.exec(message)?.[1];
    if (rival || /acompanho|rival|concorrent|no geral|todas as campanhas/.test(q)) add('viewx_clipper', rival ? { username: rival } : {});
    if (/entrar|sair|vale a pena|qual|melhor|escolh/.test(q) && !out.length) add('viewx_advice');
    if (/ganh|lucr|previs|faturar|receb|dinheiro|quanto/.test(q)) add('viewx_forecast', { days });
    if (/passou|ultrapass|subi|cresce|quem/.test(q)) add('viewx_gains', { days: 7 });
    if (/meta/.test(q)) add('viewx_goals');
    if (!out.length || /posicao|lugar|saldo|como (esta|estou|ta)/.test(q)) add('viewx_overview');
    return out;
  }
  if (/\bfalh|deu errado|nao (postou|saiu)/.test(q)) add('list_posts', { status: 'failed' });
  if (/revisao|revisar/.test(q)) add('list_review_items', { status: 'open' });
  if (/agendad|proximos posts|fila de post/.test(q)) add('list_posts', { status: 'scheduled' });
  if (/modo de post|\bregrado\b|sem leis|post\w* (tudo )?sozinh/.test(q)) add('get_posting_mode');
  if (/permiss|liberar metrica/.test(q)) add('get_analytics_access');
  if (/ganh|lucr|fatur|saldo|receb/.test(q) && mine && !/seguidor|inscrit|gancho|view/.test(q)) add('viewx_overview');
  if (/seguidor|inscrit|\bpublico\b|audiencia/.test(q) && mine) add('get_channel_analytics', { ...on, days: Math.min(days, 28) });

  const why = /em comum|padrao|funciona|estour|bomb|diferen|repet|aprend/.test(q);
  if (mine || platform) {
    if (/hora|horario|que dia|melhor dia/.test(q)) { add('get_posting_heatmap', on); add('compare_video_groups', { by: 'hour', ...on }); }
    if (/hashtag/.test(q)) add('compare_video_groups', { by: 'hashtag', ...on });
    if (/durac|segundos|tamanho|curto|longo/.test(q)) add('compare_video_groups', { by: 'duration', ...on });
    if (/pior|fracass|flop|ruim|ruins/.test(q)) add('list_video_analytics', { sort: 'against_usual', ascending: true, days: 90, limit: 6, ...on });
    if (/melhor|mais vist|\btop\b|recorde/.test(q) && !/hora|horario|dia/.test(q) || why) add('list_video_analytics', { sort: /retenc/.test(q) ? 'avg_watch_pct' : 'against_usual', days: span, limit: 6, ...on });
    if (why) { add('compare_video_groups', { by: 'duration', ...on }); add('compare_video_groups', { by: 'moment_kind', ...on }); }
    if (/engaj|retenc|curtida|comentario|envio|compartilh/.test(q) && !out.length) add('list_video_analytics', { sort: /retenc/.test(q) ? 'avg_watch_pct' : 'engagement_pct', days: Math.max(30, days), limit: 6, ...on });
    if (/view|visualiza|metric|analytic|analis|desempenh|numero|resultado|cresc|cai(u|ram|ndo)|queda|relatorio/.test(q)) {
      if (platform) add('list_video_analytics', { sort: 'views', days, limit: 8, platform });
      add('get_metrics', { days });
      if (/analis|relatorio|por que|porque|cai(u|ram|ndo)|queda/.test(q)) add('list_video_analytics', { sort: 'against_usual', days: Math.max(30, days), limit: 6, ...on });
    }
    if (/plano|cronograma|calendario|estrategia|proximo passo|o que (eu )?(faco|fazer|posto)/.test(q)) { add('get_posting_heatmap', on); add('list_video_analytics', { sort: 'against_usual', days: 90, limit: 5, ...on }); add('list_posts', { status: 'scheduled' }); }
  }
  if (/plano (de|da|para)|cronograma/.test(q) && !out.length) { add('get_posting_heatmap'); add('list_video_analytics', { sort: 'against_usual', days: 90, limit: 5 }); }
  if (/resumo|situacao|novidade|como (esta|estao|ta|vai|anda)|pendente/.test(q) && !out.length) { add('get_dashboard'); add('get_metrics', { days: 7 }); }
  return out;
}

/** Talks of the owner's videos or numbers as if it had read them. */
export const claimsData = (answer: string) => /ferramentas? mostra|(seus|teus|os) (melhores |piores |ultimos )?(videos|posts|clipes|cortes)\b|seus? (numeros|dados|canal|canais|resultados?|publico)|\bmediana\b|nos dados|foi publicad|foram publicad|teve \d/.test(fold(answer));
/** What to read then. */
export const FALLBACK: Read[] = [{ tool: 'get_metrics', args: { days: 30 } }, { tool: 'list_video_analytics', args: { sort: 'against_usual', days: 90, limit: 6 } }];

/** A rule for the future, in the owner's own words. */
const TEACHES = /\baprend[ae]\b|\bnunca\b|\bsempre (que|use|usa|faca|faz|fale|fala|escreva|escreve|coloque|coloca|responda|responde|mostre|mostra|comece|comeca|me)\b|\bnao (use|usa|fale|fala|escreva|escreve|coloque|coloca|sugira|sugere|responda|responde|repita|repete|invente|inventa|me chame|me chama|quero que voce)\b|\b(para|pare) de \w+r\b|\bprefiro\b|\bda proxima vez\b|\b(a partir de agora|de agora em diante|daqui (pra|para) frente)\b/;
/** "You got it wrong", which needs something to have been said before. */
const CORRECTS = /^(nao|errado|errou|incorreto|mentira)\b[ ,]*(e|foi|sao|era|esta|ta|isso|assim|bem|eu|voce|o|a)?\b|\b(ta|esta|tava|estava|voce|isso|resposta) (muito |tudo |toda? )?(errad\w|errou|incorret\w)\b|\bna verdade\b|\bcorrigindo\b|\bnao (e|foi|era) (bem )?(isso|assim|verdade)\b/;
const LEARN = 'com a lição em uma frase que valha para as próximas vezes, com o certo escrito; depois responda de novo, já corrigido, sem se desculpar demais';

/** The rules in a message made only of rules: these are kept word for word, with no model in between. */
export function rulesIn(message: string): string[] | null {
  const parts = message.split(/(?<=[!.\n])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length || message.includes('?') || !parts.every((p) => TEACHES.test(fold(p)) && !/https?:/.test(p))) return null;
  return parts.map((p) => {
    const rule = p.replace(/^(lumi[,: ]+|ent[aã]o[, ]+|e[, ]+|por favor[, ]+)*/i, '').replace(/^aprend[ae]( a[ií])?( que|:|,)?\s+/i, '').replace(/[.!\s]+$/, '');
    return `${rule.charAt(0).toUpperCase()}${rule.slice(1)}.`;
  }).filter((r) => r.length > 6);
}

/** The owner's correction as a rule: without "tá errado", which the model would only repeat back at them. */
export function lessonFrom(message: string, before = ''): string {
  const said = message.replace(/^\s*((lumi|n[aã]o|(isso |voc[eê] )?(t[aá]|est[aá]|tava)?\s*(muito |tudo )?(errad[oa]|incorret[oa])|(voc[eê] )?errou|na verdade|corrigindo|mentira)[\s,.:!]+)+/i, '').trim();
  const rule = (said.length > 5 ? said : message.trim()).replace(/[.!\s]+$/, '').slice(0, 220);
  return before ? `Quando a pergunta for como "${before.slice(0, 80)}", a regra é: ${rule.charAt(0).toLowerCase()}${rule.slice(1)}.` : `A regra é: ${rule.charAt(0).toLowerCase()}${rule.slice(1)}.`;
}

/** Lessons kept before they stopped calling the person "o dono". */
export const lessonNow = (lesson: string) => lesson.replace(/\bo dono quer:/, 'a regra é:').replace(/^O dono quer:/, 'A regra é:');

const ORDERS: Array<{ words: RegExp; tool: string; how: string }> = [
  { words: /\b(liga|ligue|ativa|ative|muda|mude|troca|troque|coloca|coloque|bota|deixa|usa|volta|desliga)\w*\b.*(\bmodo\b|\bregrado\b|sem leis)/, tool: 'set_posting_mode', how: 'com mode: manual, approved (Regrado) ou free (Sem leis)' },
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

/** Things asked for that are a card and not a paragraph. */
const ASKS_FOR = /\b(me da|me de|cria|crie|criar|escreve|escreva|faz|faca|fazer|monta|monte|montar|sugere|sugira|quero|preciso|gera|gere|manda|bola|pensa em)\b/;
const MADE: Array<[RegExp, string]> = [
  [/\broteiros?\b|\bscript\b/, 'roteiro'],
  [/\b(legenda|titulo|descricao)\b.*\bhashtags?\b|\bhashtags?\b.*\b(legenda|titulo|descricao)\b/, 'post'],
  [/\b(ganchos?|titulos?|legendas?|descric(?:ao|oes)|hashtags?)\b/, 'textos'],
  [/\b(plano|planejamento|checklist|lista de tarefas)\b/, 'plano'],
  [/\bpasso a passo\b/, 'passos'],
  [/\bpros e contras\b/, 'pros_contras'],
];

/** What the owner told Lumi to do, when it is an order and not a question about one. */
export function orderIn(message: string, answered = false): { tool: string; how: string } | null {
  const parts = fold(message).split(/[?!.\n]+/).map((x) => x.trim()).filter(Boolean);
  if (!/\blembr/.test(fold(message)) && parts.some((p) => TEACHES.test(p) && !QUESTION.test(p) && !WRITE_FOR_ME.test(p))) return { tool: 'aprender', how: LEARN };
  // "Faz uma legenda para um corte" asks for words; "faz um corte com legenda" asks for a video.
  const said = fold(message);
  const wanted = ASKS_FOR.test(said) && !/\bclaude\b/.test(said) ? MADE.find(([words]) => words.test(said)) : undefined;
  const video = said.search(/\b(clipes?|cortes?|videos?)\b/);
  const drawn = wanted ? { tool: 'desenhar', how: `com tipo ${wanted[1]} e os itens já escritos por você` } : null;
  if (drawn && video > said.search(wanted![0])) return drawn;
  // "Por que falhou? Posta de novo amanhã" holds a question and an order.
  for (const part of parts) {
    if (QUESTION.test(part) || WRITE_FOR_ME.test(part)) continue;
    const o = ORDERS.find((x) => x.words.test(part));
    if (o) return { tool: o.tool, how: o.how };
  }
  if (drawn) return drawn;
  return answered && parts.some((p) => CORRECTS.test(p) && !QUESTION.test(p)) ? { tool: 'aprender', how: LEARN } : null;
}

/** Does the message also ask something, beside giving an order? */
export const asksToo = (message: string) => fold(message).split(/[?!.\n]+/).some((x) => QUESTION.test(x.trim())) || message.includes('?');

const HELLO = /^(?:(?:oi+|ola|opa|e ai|eai|hey|bom dia|boa tarde|boa noite|tudo (?:bem|bom|certo|joia)|como vai|(?:com )?voce|lumi|obrigad[oa]|muito|valeu|vlw|brigad[oa]|show|beleza|legal|massa|top|perfeito|ate (?:mais|amanha|logo)|tchau|kk+|(?:ha)+)[\s,.!?]*)+$/;
/** Only a greeting or thanks: nothing to read, nothing to draw. */
export const isHello = (message: string) => HELLO.test(fold(message).trim());
