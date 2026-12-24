/**
 * The posting plan for the Viewx championships: which campaigns we clip,
 * their deadlines and rules, the daily slots, and the view-goal projection.
 *
 * Campaign facts were read off viewx.com.br on 2026-12-09. They change only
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

export const PLAN_UPDATED = '2026-12-09';

export const CAMPAIGNS: PlanCampaign[] = [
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
    note: 'No começo o líder tinha só 925 views: vale disputar o 1º lugar.',
    leaders: [
      { handle: '@Tavinzx7', views: 925, posts: 3 },
      { handle: '@wiliand', views: 260, posts: 1 },
    ],
  },
  {
    slug: 'campeonato-de-cortes-os-aculturados',
    name: 'Os Aculturados',
    perDay: 3,
    start: '2026-11-30',
    end: '2026-12-30',
    prize: 'R$ 10.000 · 1º R$ 3.000',
    hashtag: '#aculturados',
    mentions: ['@aculturadoss', '@OsAculturados'],
    status: 'active',
    note: 'Nosso melhor no YouTube. Cortes de quiz e debate com contexto.',
    leaders: [
      { handle: '@Medeiros', views: 1_071_285, posts: 37 },
      { handle: '@kfzinwq1', views: 624_117, posts: 88 },
    ],
  },
  {
    slug: 'campeonato-de-cortes-canal-tri',
    name: 'Canal Tri',
    perDay: 3,
    start: '2026-11-30',
    end: '2026-12-30',
    prize: 'R$ 10.000 · 1º R$ 3.000',
    hashtag: '#canaltri',
    mentions: ['@canaltrioficial', '@canaltri', '@CanalTriOficial'],
    status: 'active',
    note: 'Nosso melhor no TikTok. Opiniões fortes de futebol.',
    leaders: [
      { handle: '@GLADIADOR', views: 2_212_633, posts: 64 },
      { handle: '@rick_edit', views: 589_848, posts: 34 },
    ],
  },
  {
    slug: 'campeonato-de-cortes-investidor-sardinha',
    name: 'Investidor Sardinha',
    perDay: 3,
    start: '2026-11-25',
    end: '2026-12-25',
    prize: 'R$ 14.000 · 1º R$ 4.500',
    hashtag: '#investidorsardinha',
    mentions: ['@oraulsena', '@investidorsardinha'],
    status: 'new',
    note: 'Substitui o Luquet4: linguagem limpa, podcast, só 376 clipadores. Usar só a planilha de conteúdos permitidos.',
    leaders: [],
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
      { handle: '@rick_edit', views: 2_907_160, posts: 30 },
      { handle: '@Cpxclip…', views: 2_221_480, posts: 51 },
    ],
  },
];

/** Local posting times (America/Sao_Paulo) that tested best for us. */
export const DAILY_SLOTS = ['11:00', '13:30', '16:00', '18:45', '21:30'];

/** What the leaders do that we do not yet, from their boards and outliers. */
export const LESSONS = [
  {
    title: 'Menos posts, mais fortes, vencem volume',
    body: '@rick_edit lidera Luquet4 com 2,9M em 30 posts (~97k cada) e é 2º no Canal Tri. Quem joga no volume precisa de 400+ posts pro mesmo total.',
  },
  {
    title: 'Manchete na tela no 1º segundo',
    body: 'Todo corte que estourou abre com manchete em caixa alta que entrega o payoff ("O GLITCH QUE REVELA…", "NEYMAR VAI LIGAR…").',
  },
  {
    title: 'Tela dividida em live',
    body: 'Cortes de GTA que estouraram: streamer em cima, gameplay embaixo, voz desde o 1º frame.',
  },
  {
    title: 'Formato de pergunta em podcast',
    body: 'Chaveamento e "quem é o melhor" seguram até o fim e puxam comentário: serve pra Aculturados e Sardinha.',
  },
  {
    title: 'Entrar cedo',
    body: 'Lumo começou hoje; quem postar bem na 1ª semana domina a tabela.',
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
