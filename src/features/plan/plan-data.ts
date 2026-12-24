/**
 * The posting plan for the Viewx championships: which campaigns we clip,
 * their deadlines and rules, the daily slots, and the view-goal projection.
 *
 * Campaign facts were read off viewx.com.br on 2026-12-24. They change only
 * when a campaign does, so they live here as data rather than behind an API
 * Viewx does not offer. Live posts come from /api/social/posts.
 */

export interface PlanCampaign {
  slug: string;
  name: string;
  /** What we post from it each day, at most 5 (championship rule). */
  perDay: number;
  start: string;
  end: string;
  prize: string;
  hashtag: string;
  /** Required tags as the campaign's rules list them (they differ per platform). */
  mentions: string[];
  status: 'active' | 'new' | 'reduced';
  note: string;
  /** Leaderboard top 2 on the day the plan was written. */
  leaders: Array<{ handle: string; views: number; posts: number }>;
}

export const PLAN_UPDATED = '2026-12-24';

export const CAMPAIGNS: PlanCampaign[] = [
  {
    slug: 'podcast-3-irmaos',
    name: 'Podcast 3 Irmãos',
    perDay: 3,
    start: '2026-12-22',
    end: '2027-01-31',
    prize: 'R$ 7.000 · 1º R$ 2.000 · 15 prêmios',
    hashtag: '#podcast3irmaos',
    mentions: ['@podcast3irmaos'],
    status: 'new',
    note: 'Período novo desde 22/12 e a barra mais baixa para premiar. Só episódios de 2026, sem repetir vídeo na mesma rede e sem copiar corte dos outros.',
    leaders: [
      { handle: '@Guih', views: 408_959, posts: 27 },
      { handle: '@upgreidi', views: 309_643, posts: 81 },
    ],
  },
  {
    slug: 'campeonato-de-cortes-lumo',
    name: 'Lumo',
    perDay: 3,
    start: '2026-12-09',
    end: '2027-01-09',
    prize: 'R$ 10.000 · 1º R$ 3.000',
    hashtag: '#lumo',
    mentions: ['@eulumoo'],
    status: 'active',
    note: 'A segunda barra mais baixa das que você já está: vale continuar.',
    leaders: [
      { handle: '@mikerich', views: 178_800, posts: 123 },
    ],
  },
  {
    slug: 'campeonato-de-cortes-os-aculturados',
    name: 'Os Aculturados',
    perDay: 1,
    start: '2026-11-30',
    end: '2026-12-30',
    prize: 'R$ 10.000 · 1º R$ 3.000',
    hashtag: '#aculturados',
    mentions: ['@aculturadoss', '@OsAculturados'],
    status: 'reduced',
    note: 'Fora de alcance até o fim. Só clipes que já estão prontos.',
    leaders: [
      { handle: '@Medeiros', views: 2_140_000, posts: 85 },
    ],
  },
  {
    slug: 'campeonato-de-cortes-canal-tri',
    name: 'Canal Tri',
    perDay: 1,
    start: '2026-11-30',
    end: '2026-12-30',
    prize: 'R$ 10.000 · 1º R$ 3.000',
    hashtag: '#canaltri',
    mentions: ['@canaltrioficial', '@canaltri', '@CanalTriOficial'],
    status: 'reduced',
    note: 'Fora de alcance até o fim. Só clipes que já estão prontos.',
    leaders: [
      { handle: '@GLADIADOR', views: 5_060_000, posts: 60 },
      { handle: '@rick_edit', views: 1_500_000, posts: 93 },
    ],
  },
  {
    slug: 'campeonato-de-cortes-investidor-sardinha',
    name: 'Investidor Sardinha',
    perDay: 1,
    start: '2026-11-25',
    end: '2026-12-25',
    prize: 'R$ 14.000 · 1º R$ 4.500',
    hashtag: '#investidorsardinha',
    mentions: ['@oraulsena', '@investidorsardinha'],
    status: 'reduced',
    note: 'Acaba em 25/12 e está fora de alcance.',
    leaders: [
      { handle: '@mickael_alecsander', views: 6_020_000, posts: 339 },
      { handle: '@lorran', views: 2_820_000, posts: 1082 },
    ],
  },
  {
    slug: 'campeonato-de-cortes-luquet4',
    name: 'Luquet4',
    perDay: 1,
    start: '2026-12-05',
    end: '2027-01-05',
    prize: 'R$ 15.000 · 1º R$ 5.000',
    hashtag: '#luquet4',
    mentions: [],
    status: 'reduced',
    note: 'No máximo 1 corte limpo de GTA por dia. Pular palavrão pesado.',
    leaders: [
      { handle: '@Cpxclipes', views: 6_520_000, posts: 140 },
      { handle: '@rick_edit', views: 4_390_000, posts: 77 },
    ],
  },
];

/** Local posting times (America/Sao_Paulo) that tested best for us. */
export const DAILY_SLOTS = ['11:00', '13:30', '16:00', '18:45', '21:30'];

/** What the leaders do that we do not yet, from their boards and outliers. */
export const LESSONS = [
  {
    title: 'Um momento, até 45 segundos',
    body: 'Nos mais vistos das sete campanhas, metade tem 30 s ou menos e 14 de 20 têm até 45. Só passa de um minuto quem traz algo novo em cada frase.',
  },
  {
    title: 'Manchete na tela do começo ao fim',
    body: 'Nome famoso + verbo forte + o que causou, sem entregar o final: "RODINEI PERDEU A LINHA APÓS JUNINHO FALAR ISSO". Está em 19 de 23.',
  },
  {
    title: 'Quem fala em cima, o assunto embaixo',
    body: 'Cerca de dois em cada três usam duas telas. A de baixo mostra exatamente o que está sendo dito: o lance, o vídeo, a prova.',
  },
  {
    title: 'Menos efeito, fim seco',
    body: 'Voz e risada reais, quase nenhum zoom, música ou transição. Acaba no auge, no máximo um segundo depois.',
  },
  {
    title: 'Menos posts, mais fortes, vencem volume',
    body: 'O 1º do Luquet4 faz cerca de 47 mil views por post e o @rick_edit 48 mil no Cris Guedes. O 3 Irmãos até proíbe volume alto.',
  },
];

export type Scenario = 'conservative' | 'base' | 'target';

export const SCENARIOS: Record<Scenario, { label: string; videosPerDay: number; startViews: number; weeklyGrowth: number }> = {
  // Today's numbers held flat: median 503 TikTok views at 24 h, plus YouTube and Instagram.
  conservative: { label: 'Conservador', videosPerDay: 10, startViews: 700, weeklyGrowth: 1 },
  base: { label: 'Base', videosPerDay: 12, startViews: 800, weeklyGrowth: 1.25 },
  target: { label: 'Meta', videosPerDay: 13, startViews: 900, weeklyGrowth: 1.45 },
};

/**
 * Cumulative views per scenario, one point per day from `from` to `to`.
 *
 * Each video counts once across its three platforms. Views per video grow
 * by the scenario's weekly factor, compounding daily — the learning curve
 * from better hooks and the v4 scorer.
 */
export function projectViews(from: Date, to: Date) {
  const days = Math.max(1, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
  const totals: Record<Scenario, number> = { conservative: 0, base: 0, target: 0 };
  const points: Array<{ day: string } & Record<Scenario, number>> = [];
  for (let i = 0; i <= days; i++) {
    const date = new Date(from.getTime() + i * 86_400_000);
    for (const key of Object.keys(SCENARIOS) as Scenario[]) {
      const s = SCENARIOS[key];
      const perVideo = s.startViews * Math.pow(s.weeklyGrowth, i / 7);
      totals[key] += i === 0 ? 0 : perVideo * s.videosPerDay;
    }
    points.push({
      day: date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }),
      conservative: Math.round(totals.conservative),
      base: Math.round(totals.base),
      target: Math.round(totals.target),
    });
  }
  return points;
}

/** Days left until a YYYY-MM-DD deadline (end of that day), never negative. */
export function daysLeft(end: string, now = new Date()) {
  const ms = new Date(`${end}T23:59:00-03:00`).getTime() - now.getTime();
  return Math.max(0, Math.ceil(ms / 86_400_000));
}
