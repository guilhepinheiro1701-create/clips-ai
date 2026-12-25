/**
 * Lumi's tools: every tool Claude has over MCP (services/mcp.ts), offered a
 * few at a time. A 4B model given seventy tools picks badly and has no room
 * left to read, so the words of the message choose about ten, and
 * `achar_ferramenta` brings any other one in.
 *
 * Reading runs at once. Anything that changes something becomes a card the
 * owner taps, and then the server, not the model, runs it.
 */
import { fold, terms } from './knowledge';

export interface ToolSpec { name: string; description: string; inputSchema: Record<string, unknown> }

/** Where a tool belongs, which words call for it, and its tools, most useful first. */
const GROUPS: Array<{ words: RegExp; tools: string[] }> = [
  { words: /comentario|comentam|publico (diz|fala|acha)/, tools: ['get_video_comments', 'list_video_analytics'] },
  { words: /\bcurt(ir|e|a|am)\b.*(meus?\b|propri|sozinh|automatic)|(autom?\w*|sozinh\w*|test\w+).*\bcurt|curtidas? automatic/, tools: ['get_self_likes', 'set_self_like', 'test_self_like'] },
  { words: /modo|regrado|sem leis|automatic|sozinh/, tools: ['get_posting_mode', 'set_posting_mode'] },
  { words: /concorren|rivais|rival\b|outros canais|em alta|emplac|viraliz|palavra.?chave|pesquisar? (o )?(assunto|tema)|nota.*titulo|titulo.*nota/, tools: ['list_rival_videos', 'get_rival_patterns', 'list_rivals', 'search_keyword', 'compare_titles', 'add_rival', 'compare_rivals', 'get_rival'] },
  { words: /viewx|campanha|campeonato|ranking|premio|lucro|ganh[aeo]|dinheiro|renda|posicao|colocad|saque|saldo|quanto (eu )?(vou|faturei)/, tools: ['viewx_overview', 'viewx_advice', 'viewx_forecast', 'viewx_gains', 'viewx_campaigns', 'viewx_campaign_ranking', 'viewx_goals', 'viewx_simulate', 'viewx_clipper', 'viewx_best_split', 'viewx_join', 'viewx_leave'] },
  { words: /revis|aprovad|pedir ajuste|correc/, tools: ['list_review_items', 'get_review_item', 'schedule_review_item'] },
  { words: /(cancel|remarc|adia|antecip|mud|troc|corrig|arrum|edit)\w*.*(post|agend|legenda|horario|hora\b)|(post|agend)\w*.*(errad|cancel)/, tools: ['list_posts', 'update_post', 'cancel_post', 'retry_post'] },
  { words: /post(ar|ad|e|o|s|ou|agem)|agend|public(ar|ad|a|ou)|falh|fila|calendario/, tools: ['list_posts', 'get_dashboard', 'retry_post', 'schedule_review_item', 'post_clip', 'copy_scheduled_posts', 'list_review_items', 'use_latest_render'] },
  { words: /melhor|pior|padrao|compar|horario|hora|dia da semana|duracao|hashtag|gancho|funciona|repete|dica|estrategia|analis/, tools: ['compare_video_groups', 'get_posting_heatmap', 'list_video_analytics', 'list_top_videos'] },
  { words: /view|visualiza|metric|analytic|analis|desempenh|numero|resultado|cresc|cai(u|ram|ndo)|queda|engaj|retenc|curtida|alcance|semana|mes|hoje|canal|canais|relatorio/, tools: ['get_metrics', 'list_video_analytics', 'list_top_videos', 'get_video_analytics', 'compare_video_groups', 'get_channel_analytics'] },
  { words: /seguidor|inscrit|audiencia|publico|idade|pais|cidade/, tools: ['get_channel_analytics', 'query_youtube_analytics'] },
  { words: /https?:|link|projeto|baixar|importar|video novo|live|podcast/, tools: ['create_project_from_link', 'list_projects', 'get_project', 'get_job_status', 'get_transcript'] },
  { words: /clipe|corte|render|legenda|titulo|favorit|transcri/, tools: ['list_clips', 'list_projects', 'update_clip', 'render_clip', 'favorite_clip', 'get_clip_captions', 'get_transcript', 'create_clip', 'submit_for_review'] },
  { words: /aprendizado|preset|neuronio|gosto|ensinar|treinar/, tools: ['list_learning_presets', 'get_learning_preset', 'add_learning_example', 'set_neuron', 'set_preset_params', 'create_learning_preset'] },
  { words: /camada|musica|efeito|biblioteca|midia|imagem|zoom|enquadr|layout|editar/, tools: ['get_clip_timeline', 'edit_clip', 'list_media', 'reframe_clip', 'search_videos', 'import_media', 'undo_edit'] },
  { words: /permiss|liberar|conta|conectad|rede social|redes sociais/, tools: ['list_social_accounts', 'get_analytics_access'] },
  { words: /pendente|andamento|processando|status|situacao|resumo|como (esta|estao|ta|vai)|novidade|hoje/, tools: ['get_dashboard', 'get_metrics', 'list_review_items'] },
];
const DEFAULT = ['get_metrics', 'get_dashboard', 'list_top_videos', 'list_video_analytics', 'compare_video_groups', 'list_clips'];
const MOST = 9;

/** Pictures only a bigger model can judge, a link with a secret in it, and guides this prompt already covers. */
const NEVER = new Set(['view_clip', 'view_media', 'create_upload_link', 'get_analytics_guide', 'get_editing_guide', 'get_rivals_guide', 'view_rival_covers', 'answer_owner_request']);
/** Harmless and undone with one tap. */
const FREE = new Set(['favorite_clip', 'viewx_sync', 'refresh_rivals']);

export function needsYes(name: string, args: Record<string, unknown>): boolean {
  if (FREE.has(name)) return false;
  if (name === 'viewx_goals') return Object.keys(args).length > 0;
  if (name === 'copy_scheduled_posts') return args.dry_run !== true;
  if (name === 'viewx_join' || name === 'viewx_leave') return true;
  return !/^(get|list|query|compare|search|find)_|^viewx_/.test(name);
}

export function pickTools(message: string, before = ''): string[] {
  const chosen = new Set<string>();
  const add = (text: string) => { for (const g of GROUPS) if (g.words.test(fold(text))) for (const t of g.tools.slice(0, 6)) if (chosen.size < MOST) chosen.add(t); };
  add(message);
  // "e no TikTok?" says nothing by itself: what was being talked about does.
  if (chosen.size < 4) add(before);
  if (chosen.size < 3) for (const t of DEFAULT) chosen.add(t);
  return [...chosen];
}

/** A tool as a small model needs it: what it is for in a sentence or two, and short arguments. */
export function slim(tool: ToolSpec) {
  const cut = (whole: string, n: number) => {
    // Written for Claude, who works for "the owner". A model that talks with that person would call them so.
    const s = whole.replace(/\bowner\b/g, 'user');
    if (s.length <= n) return s;
    const end = s.slice(0, n).lastIndexOf('. ');
    return end > n * 0.4 ? s.slice(0, end + 1) : `${s.slice(0, n - 1)}…`;
  };
  const props = Object.entries((tool.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>)
    .map(([k, v]) => [k, { ...v, ...(typeof v.description === 'string' ? { description: cut(v.description, 110) } : {}) }]);
  return { type: 'function' as const, function: { name: tool.name, description: cut(tool.description, 260), parameters: { type: 'object', properties: Object.fromEntries(props), required: tool.inputSchema.required ?? [] } } };
}

const own = (name: string, description: string, properties: Record<string, unknown>, required: string[]) => ({ type: 'function' as const, function: { name, description, parameters: { type: 'object', properties, required } } });
const text = (description: string) => ({ type: 'string', description });

/** What Lumi has beyond the MCP tools. */
export const OWN_TOOLS = [
  own('consultar_estudo', 'Procura no estudo sobre redes sociais, SEO, ganchos, retenção, títulos, horários, monetização, direitos autorais, Viewx e uso do ClipForge.', { assunto: text('O assunto, em poucas palavras.') }, ['assunto']),
  own('desenhar', 'Desenha um cartão na conversa, no lugar certo da resposta. Escolha o tipo pelo que o usuário precisa ver: textos (ganchos, títulos, legendas para copiar), plano (tarefas), roteiro (vídeo por tempo), post (título, legenda e hashtags juntos), passos (como fazer), comparar (dois lados), antes_depois, pros_contras, prioridade (ideias por impacto e esforço), opcoes (o usuário escolhe com um toque), linha_do_tempo, funil, medidor, barras, colunas, linha, linhas (várias séries), pizza, tabela. Só números que vieram das ferramentas ou do usuário.', {
    tipo: { type: 'string', enum: ['textos', 'plano', 'roteiro', 'post', 'passos', 'comparar', 'antes_depois', 'pros_contras', 'prioridade', 'opcoes', 'linha_do_tempo', 'funil', 'medidor', 'barras', 'colunas', 'linha', 'linhas', 'pizza', 'tabela'] },
    titulo: text('Título curto.'),
    unidade: { type: 'string', enum: ['whole', 'pct', 'brl', 'sec', 'times'], description: 'Para os que têm números.' },
    itens: { type: 'array', description: 'Barras, colunas, pizza e funil: [nome, número]. Linha: [data AAAA-MM-DD, número]. Tabela: cada linha, a primeira com os nomes das colunas. Plano: [tarefa, quando]. Comparar: primeira linha ["", lado A, lado B], depois [o quê, valor A, valor B]. Pros_contras: ["pro" ou "contra", frase]. Textos: [texto, por que funciona]. Roteiro: ["0-3s", fala, o que aparece]. Post: ["titulo", ...], ["legenda", ...], ["hashtags", ...], ["rede", ...]. Passos: [passo, detalhe]. Antes_depois: [o quê, antes, agora]. Prioridade: [ideia, impacto 1 a 5, esforço 1 a 5]. Opcoes: [opção, explicação]. Linha_do_tempo: [quando, o quê]. Medidor: [nome, valor, máximo]. Linhas: a primeira ["", série A, série B], depois [data, valor A, valor B].', items: { type: 'array', items: { type: 'string' } } },
  }, ['tipo', 'titulo', 'itens']),
  own('lembrar', 'Guarda algo que o usuário contou sobre si, o canal ou como prefere as coisas, para as próximas conversas.', { fato: text('Uma frase completa.') }, ['fato']),
  own('aprender', 'Guarda uma lição quando o usuário corrige você ou diz como quer as coisas, para não errar de novo.', { licao: text('Uma regra curta e completa, com o certo escrito. Ex.: "Posts do TikTok vão como rascunho: não contam como publicados."') }, ['licao']),
  own('pedir_ao_claude', 'Escreve um pedido para o Claude, a IA maior que produz e edita vídeos: fazer clipes novos, procurar vídeos, edições complexas, tarefas em quantidade. O usuário confirma antes de enviar.', { titulo: text('Título curto do pedido.'), pedido: text('O pedido completo, com quantidade, assunto, redes, prazo e tudo o que o usuário disse.') }, ['titulo', 'pedido']),
  own('achar_ferramenta', 'Encontra outra função do app quando nenhuma das suas serve.', { preciso: text('O que precisa fazer.') }, ['preciso']),
];

const FIND_WORDS: Record<string, string> = {
  add_rival: 'seguir acompanhar adicionar concorrente canal rival', remove_rival: 'parar seguir tirar concorrente canal rival', update_rival: 'alerta aviso nota concorrente rival', refresh_rivals: 'atualizar ler concorrentes agora',
  viewx_join: 'entrar participar inscrever campanha campeonato viewx', viewx_leave: 'sair deixar abandonar campanha campeonato viewx',  get_self_likes: 'curtir curtida automatica proprios posts', set_self_like: 'ligar desligar curtida automatica proprios posts', test_self_like: 'testar curtir ultimo post', set_posting_mode: 'modo postagem automatico regrado sem leis manual ligar desligar', delete_media: 'apagar excluir midia biblioteca', join_clips: 'juntar compilacao unir clipes', save_social_handles: 'arroba perfil criador marcar', undo_edit: 'desfazer', edit_clip: 'editar camada musica efeito cor velocidade', reframe_clip: 'enquadrar rosto camera', edit_clip_captions: 'legenda corrigir palavra', import_media: 'importar baixar midia imagem audio', search_videos: 'procurar video youtube internet', set_neuron: 'neuronio peso fator', viewx_query: 'viewx consulta avancada', resolve_review_notes: 'resolver nota revisao', create_project_from_media: 'projeto da biblioteca', cancel: 'cancelar',
};

/** Other tools by what they do, best first. */
export function findTools(all: ToolSpec[], need: string, limit = 4): ToolSpec[] {
  const wanted = terms(need);
  const grouped = new Set(GROUPS.filter((g) => g.words.test(fold(need))).flatMap((g) => g.tools));
  return all
    .filter((t) => !NEVER.has(t.name))
    .map((t) => { const have = new Set(terms(`${t.name.replace(/_/g, ' ')} ${FIND_WORDS[t.name] ?? ''} ${t.description}`)); return { t, score: wanted.filter((w) => have.has(w)).length * 2 + (grouped.has(t.name) ? 1 : 0) }; })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.t);
}

/** What a step says while it runs, and what a confirmation asks. */
const WORDS: Record<string, [string, string?]> = {
  consultar_estudo: ['Consultando o estudo'], desenhar: ['Desenhando'], lembrar: ['Guardando na memória'], aprender: ['Aprendendo com você'], pedir_ao_claude: ['Escrevendo o pedido ao Claude'], achar_ferramenta: ['Procurando a função certa'],
  get_metrics: ['Lendo as views'], get_dashboard: ['Vendo a situação geral'], list_top_videos: ['Buscando os vídeos mais vistos'], list_video_analytics: ['Lendo os números dos vídeos'], get_video_analytics: ['Analisando um vídeo'],
  compare_video_groups: ['Comparando grupos de vídeos'], get_channel_analytics: ['Lendo os números das contas'], get_posting_heatmap: ['Montando o mapa de horários'], get_posting_mode: ['Vendo o modo de postagem'], get_self_likes: ['Vendo as curtidas automáticas'], set_self_like: ['Mudando as curtidas automáticas', 'Mudar as curtidas automáticas'], test_self_like: ['Curtindo o último post', 'Curtir o último post agora'], set_posting_mode: ['Preparando a mudança', 'Mudar o modo de postagem'], get_video_comments: ['Lendo os comentários'], query_youtube_analytics: ['Consultando o YouTube'], get_analytics_access: ['Vendo as permissões'],
  list_posts: ['Vendo os posts'], list_clips: ['Vendo os clipes'], list_projects: ['Vendo os projetos'], list_review_items: ['Vendo a revisão'], get_transcript: ['Lendo a transcrição'], get_job_status: ['Vendo o andamento'],
  viewx_overview: ['Lendo a sua conta Viewx'], viewx_advice: ['Avaliando as campanhas'], viewx_forecast: ['Calculando a previsão'], viewx_gains: ['Vendo quem ganhou mais views'], viewx_campaigns: ['Vendo as campanhas'], viewx_campaign_ranking: ['Lendo o ranking'], viewx_goals: ['Vendo as metas', 'Mudar as metas da Viewx'], viewx_simulate: ['Simulando'], viewx_join: ['Preparando a entrada', 'Entrar na campanha'], viewx_leave: ['Preparando a saída', 'Sair da campanha'], viewx_clipper: ['Comparando clipadores'], viewx_best_split: ['Achando a melhor divisão das views'], viewx_sync: ['Atualizando a Viewx'], viewx_my_posts: ['Vendo os seus posts na Viewx'],
  list_rivals: ['Vendo os concorrentes'], list_rival_videos: ['Buscando o que emplacou nos concorrentes'], get_rival: ['Analisando um concorrente'], get_rival_patterns: ['Comparando os vídeos dos concorrentes'], search_keyword: ['Procurando o assunto no YouTube'], compare_titles: ['Avaliando os títulos'], refresh_rivals: ['Lendo os concorrentes'],
  get_rival_brief: ['Montando o que cortar agora'], search_my_transcripts: ['Procurando nos seus vídeos'], compare_rivals: ['Comparando os concorrentes'], get_rival_video: ['Analisando um vídeo'], get_rival_transcript: ['Lendo a fala de um vídeo'], get_rival_comments: ['Lendo os comentários'], get_rival_heatmap: ['Montando o mapa de horários'], find_rival_channels: ['Procurando canais'],
  add_rival: ['Preparando', 'Seguir este concorrente'], update_rival: ['Preparando', 'Mudar o concorrente'], remove_rival: ['Preparando', 'Parar de seguir este concorrente'],
  favorite_clip: ['Marcando favorito'], search_videos: ['Procurando vídeos'],
  post_clip: ['Preparando o post', 'Postar o clipe'], retry_post: ['Preparando o post', 'Postar de novo'], update_post: ['Preparando a mudança', 'Mudar o post agendado'], cancel_post: ['Preparando o cancelamento', 'Cancelar o post agendado'], schedule_review_item: ['Preparando o agendamento', 'Agendar o clipe'], copy_scheduled_posts: ['Vendo a agenda', 'Copiar os agendamentos para outra rede'], use_latest_render: ['Preparando a troca', 'Usar o vídeo novo nos posts agendados'],
  create_project_from_link: ['Preparando o projeto', 'Criar um projeto'], create_project_from_media: ['Preparando o projeto', 'Criar um projeto'], create_clip: ['Preparando o clipe', 'Criar um clipe'], update_clip: ['Preparando a mudança', 'Mudar o clipe'], render_clip: ['Preparando a renderização', 'Renderizar o clipe'],
  edit_clip: ['Preparando a edição', 'Editar o clipe'], reframe_clip: ['Preparando a edição', 'Mudar o enquadramento'], edit_clip_captions: ['Preparando a edição', 'Mudar as legendas'], undo_edit: ['Preparando', 'Desfazer a última edição'], join_clips: ['Preparando', 'Juntar os clipes'],
  submit_for_review: ['Preparando', 'Mandar para a Revisão'], resolve_review_notes: ['Preparando', 'Marcar as correções como feitas'], save_social_handles: ['Preparando', 'Guardar os perfis'],
  import_media: ['Preparando', 'Trazer para a biblioteca'], update_media: ['Preparando', 'Mudar um item da biblioteca'], delete_media: ['Preparando', 'Apagar da biblioteca'],
  create_learning_preset: ['Preparando', 'Criar um aprendizado'], add_learning_example: ['Preparando', 'Ensinar com um exemplo'], set_neuron: ['Preparando', 'Mudar um neurônio'], set_preset_params: ['Preparando', 'Mudar o aprendizado'],
};
export const doing = (name: string) => WORDS[name]?.[0] ?? 'Consultando o app';
/** The same step once it is over: "Lendo as views" becomes "Li as views". */
const OVER: Record<string, [string, string]> = {
  Lendo: ['Li', 'ler'], Vendo: ['Vi', 'ver'], Buscando: ['Busquei', 'buscar'], Procurando: ['Procurei', 'procurar'], Consultando: ['Consultei', 'consultar'], Desenhando: ['Desenhei', 'desenhar'], Guardando: ['Guardei', 'guardar'], Aprendendo: ['Aprendi', 'aprender'], Escrevendo: ['Escrevi', 'escrever'],
  Analisando: ['Analisei', 'analisar'], Comparando: ['Comparei', 'comparar'], Montando: ['Montei', 'montar'], Preparando: ['Preparei', 'preparar'], Avaliando: ['Avaliei', 'avaliar'], Calculando: ['Calculei', 'calcular'], Simulando: ['Simulei', 'simular'], Achando: ['Achei', 'achar'], Atualizando: ['Atualizei', 'atualizar'], Marcando: ['Marquei', 'marcar'],
};
export function over(label: string, ok: boolean): string {
  const [verb = '', ...rest] = label.split(' ');
  const [past, base] = OVER[verb] ?? [verb, verb.toLowerCase()];
  return [ok ? past : `Não consegui ${base}`, ...rest].join(' ');
}
/** Several things at once, in one line: "Lendo as views e os números dos vídeos". */
export function together(labels: string[]): string {
  const all = [...new Set(labels)];
  const [first = '', ...more] = all;
  const verb = first.split(' ')[0]!;
  const rest = more.map((l) => (l.startsWith(`${verb} `) ? l.slice(verb.length + 1) : `${l.charAt(0).toLowerCase()}${l.slice(1)}`));
  return rest.length ? `${[first, ...rest.slice(0, -1)].join(', ')} e ${rest.at(-1)}` : first;
}
export const asking = (name: string) => WORDS[name]?.[1] ?? 'Fazer esta mudança';

export const ARG_WORDS: Record<string, string> = {
  profile: 'Perfil', rival_id: 'Concorrente', profiles: 'Perfis', note: 'Anotação', alerts: 'Avisos',
  slug: 'Campanha', on: 'Ligar', other_account: 'Pela sua outra conta', mode: 'Modo', times: 'Horários', min_score: 'Nota mínima', include_old: 'Incluir clipes antigos', auto_render: 'Renderizar sozinho',
  clip_id: 'Clipe', clip_ids: 'Clipes', post_id: 'Post', review_id: 'Clipe', project_id: 'Projeto', media_id: 'Arquivo', platforms: 'Redes', platform: 'Rede', title: 'Título', name: 'Nome', caption: 'Legenda', hashtags: 'Hashtags', privacy: 'Privacidade', schedule_at: 'Quando', url: 'Link',
  start_sec: 'Início (s)', end_sec: 'Fim (s)', from: 'De', to: 'Para', monthly_earnings: 'Ganhos no mês', daily_views: 'Views por dia', positions: 'Posições', on_screen_title: 'Título na tela', emphasis_words: 'Palavras em destaque', message: 'Recado', resolution: 'O que mudou', operations: 'Edições', preset_id: 'Aprendizado', learning_preset: 'Aprendizado', factor: 'Fator', value: 'Valor', texts: 'Textos', vod_mode: 'Formato', include_published: 'Incluir já publicados', per_platform: 'Por rede',
};

export function known(all: ToolSpec[], name: string): ToolSpec | undefined {
  return NEVER.has(name) ? undefined : all.find((t) => t.name === name);
}
