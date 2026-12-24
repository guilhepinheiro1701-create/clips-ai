/** Lumi's parts that need no model: what it reads first, which orders it hears, what it may do alone, and what it refuses to draw. */
import { describe, expect, it } from 'vitest';
import { asksToo, daysIn, isHello, orderIn, claimsData, lessonFrom, readAhead, rulesIn } from '@/agent/ahead';
import { ownCard, toNumber } from '@/agent/draw';
import { toYou } from '@/agent/lift';
import { fold, NOTES, search } from '@/agent/knowledge';
import { cardsFor, textFor, unsupported, unsupportedShares, withoutIds } from '@/agent/present';
import { findTools, known, needsYes, pickTools } from '@/agent/tools';
import { TOOLS } from '@/services/mcp';

const read = (q: string, before?: string) => readAhead(q, before).map((r) => r.tool);

describe('the study', () => {
  it('has notes that are whole and named once', () => {
    expect(NOTES.length).toBeGreaterThan(80);
    expect(new Set(NOTES.map((n) => n.title)).size).toBe(NOTES.length);
    for (const n of NOTES) expect(n.text.length, n.title).toBeGreaterThan(60);
  });
  it.each([['quantas hashtags no instagram', /hashtag/i], ['posso cortar podcast sem autorização', /autoral|autoriza|direito/i], ['como melhorar a retenção', /reten/i]])('finds %s', (q, title) => {
    expect(search(q, 3).some((n) => title.test(n.title) || title.test(n.text))).toBe(true);
  });
  it('finds nothing for noise', () => expect(search('zzzz qqqq', 3)).toEqual([]));
});

describe('reading before answering', () => {
  it('reads the numbers a question needs', () => {
    expect(read('Como foram as minhas views este mês?')).toContain('get_metrics');
    expect(read('O que os meus melhores vídeos têm em comum?')).toEqual(['list_video_analytics', 'compare_video_groups', 'compare_video_groups']);
    expect(read('Por que um post falhou?')).toEqual(['list_posts']);
    expect(read('Vale a pena entrar em qual campanha da viewx e quanto vou ganhar?')).toEqual(['viewx_advice', 'viewx_forecast']);
  });
  it('follows a short question with the one before it', () => {
    const r = readAhead('e no tiktok?', 'O que os meus melhores vídeos têm em comum?');
    expect(r[0]).toMatchObject({ tool: 'list_video_analytics', args: { platform: 'tiktok' } });
  });
  it('puts networks side by side with the totals of all', () => { expect(read('Compara TikTok, YouTube e Instagram numa tabela')).toEqual(['get_metrics', 'list_video_analytics']); });
  it('reads nothing to write hooks or a request', () => {
    expect(read('Me dá 5 ganchos fortes para um corte de futebol')).toEqual([]);
    expect(read('Pede pro claude fazer mais 5 clipes')).toEqual([]);
  });
  it('only names tools that exist and need no confirmation', () => {
    for (const q of ['resumo de hoje', 'minhas views da semana', 'quantos seguidores eu tenho', 'que horas posto', 'meus piores vídeos', 'favorita o melhor clipe', 'minha meta na viewx', 'o que está na revisão', 'monta um plano da semana']) {
      const r = readAhead(q);
      expect(r.length, q).toBeGreaterThan(0);
      for (const x of r) { expect(TOOLS.some((t) => t.name === x.tool), x.tool).toBe(true); expect(needsYes(x.tool, x.args)).toBe(false); }
    }
  });
  it('counts days', () => {
    expect([daysIn(fold('últimos 3 meses')), daysIn('esta semana'), daysIn('views'), daysIn('ultimas 2 semanas')]).toEqual([90, 7, 30, 14]);
  });
});

describe('orders', () => {
  it.each([
    ['Por que um post falhou? Pode postar de novo amanhã às 18h', 'retry_post'],
    ['Lembra que eu não gosto de legenda amarela', 'lembrar'],
    ['favorita o meu melhor clipe', 'favorite_clip'],
    ['Pede pro claude fazer mais 5 clipes do Rick', 'pedir_ao_claude'],
    ['Faz mais 3 clipes do podcast', 'pedir_ao_claude'],
    ['agenda o clipe aprovado para sexta', 'schedule_review_item'],
    ['Monta um plano de posts para esta semana', 'desenhar'],
    ['Me dá 5 ganchos fortes para um corte de futebol', 'desenhar'],
    ['Faz uma legenda e hashtags para um corte de podcast', 'desenhar'],
    ['Cria um título para o vídeo do Yamal', 'desenhar'],
    ['Faz um corte do Yamal com legenda amarela', 'pedir_ao_claude'],
    ['Escreve um roteiro de 30 segundos', 'desenhar'],
  ])('%s', (q, tool) => expect(orderIn(q)?.tool).toBe(tool));
  it.each(['Que horas eu devo postar?', 'Como postar no TikTok', 'Vale a pena fazer clipes de podcast?', 'Quais títulos meus funcionam melhor?', 'Quantos clipes eu favoritei?'])('%s is not one', (q) => expect(orderIn(q)).toBeNull());
  it('hears a question beside the order', () => {
    expect(asksToo('Por que falhou? Posta de novo')).toBe(true);
    expect(asksToo('favorita o meu melhor clipe')).toBe(false);
  });
});

describe('greetings', () => {
  it.each(['Oi, tudo bem?', 'bom dia Lumi!', 'Valeu', 'muito obrigado'])('%s asks for nothing', (q) => expect(isHello(q)).toBe(true));
  it.each(['Oi, como estão minhas views?', 'tudo bem postar hoje?', 'melhor', 'ok, pode agendar'])('%s is a request', (q) => expect(isHello(q)).toBe(false));
});

describe('learning from the owner', () => {
  it.each(['Nunca mais use emoji', 'Prefiro respostas curtas', 'Da próxima vez me mostra a tabela', 'Não fale em alcance, fale em views', 'Aprende: segunda eu não posto'])('%s is a lesson', (q) => expect(orderIn(q)?.tool).toBe('aprender'));
  it.each(['Tá errado, o TikTok vai como rascunho', 'Não, são 3 posts por dia', 'Na verdade eu posto às 18h', 'Você errou o nome da campanha'])('%s corrects an answer', (q) => {
    expect(orderIn(q, true)?.tool).toBe('aprender');
    expect(orderIn(q, false)).toBeNull();
  });
  it('leaves questions, plain orders and things to remember alone', () => {
    expect(orderIn('Por que meu vídeo deu errado?', true)).toBeNull();
    expect(orderIn('O que deu errado no post?', true)).toBeNull();
    expect(orderIn('Não, agenda para sexta', true)?.tool).toBe('schedule_review_item');
    expect(orderIn('Lembra que eu nunca posto domingo', true)?.tool).toBe('lembrar');
  });
  it('keeps a plain rule word for word', () => {
    expect(rulesIn('Lumi, nunca mais use emoji!')).toEqual(['Nunca mais use emoji.']);
    expect(rulesIn('Aprende que segunda eu não posto')).toEqual(['Segunda eu não posto.']);
    expect(rulesIn('Prefiro respostas curtas. E quantas views eu tive?')).toBeNull();
    expect(rulesIn('Tá errado, são 3')).toBeNull();
  });
});

describe('talking with you', () => {
  it.each([
    ['O dono quer crescer.', 'Você quer crescer.'],
    ['Os vídeos do dono tiveram 3 mil views.', 'Os seus vídeos tiveram 3 mil views.'],
    ['Vi a conta do usuário no TikTok.', 'Vi a sua conta no TikTok.'],
    ['Views dos vídeos do dono subiram.', 'Views dos seus vídeos subiram.'],
    ['Isso cabe ao dono decidir.', 'Isso cabe a você decidir.'],
    ['Falta o toque do dono.', 'Falta o seu toque.'],
    ['Aprovado pelo dono.', 'Aprovado por você.'],
    ['Peça ao dono da página.', 'Peça ao dono da página.'],
    ['O dono do vídeo pode bloquear.', 'O dono do vídeo pode bloquear.'],
    ['Peça a autorização do dono do vídeo.', 'Peça a autorização do dono do vídeo.'],
    ['O nome do usuário @fulano aparece.', 'O nome do usuário @fulano aparece.'],
  ])('%s', (said, right) => expect(toYou(said)).toBe(right));
  it('has no "dono" in the study except owners of other things', () => {
    for (const n of NOTES) expect(toYou(n.text), n.title).toBe(n.text);
  });
});

describe('what it may do', () => {
  it('asks before anything that changes something', () => {
    const free = TOOLS.filter((t) => !needsYes(t.name, {})).map((t) => t.name);
    for (const name of ['post_clip', 'retry_post', 'schedule_review_item', 'delete_media', 'edit_clip', 'render_clip', 'create_project_from_link', 'copy_scheduled_posts', 'set_neuron', 'save_social_handles', 'import_media']) expect(free, name).not.toContain(name);
    expect(needsYes('viewx_goals', { monthly: 1 })).toBe(true);
    expect(needsYes('viewx_join', { slug: 'x' }) && needsYes('viewx_leave', { slug: 'x' })).toBe(true);
    expect(needsYes('copy_scheduled_posts', { dry_run: true })).toBe(false);
  });
  it('offers few tools at a time, all real', () => {
    const names = pickTools('analisa meus posts, a viewx e a revisão, e agenda os melhores clipes');
    expect(names.length).toBeLessThanOrEqual(9);
    for (const n of names) expect(known(TOOLS, n), n).toBeTruthy();
    expect(findTools(TOOLS, 'apagar arquivo da biblioteca').map((t) => t.name)).toContain('delete_media');
    expect(findTools(TOOLS, 'ver os quadros do clipe').map((t) => t.name)).not.toContain('view_clip');
  });
});

describe('numbers', () => {
  it('reads them as people write them', () => expect(['1.234,5', '12 mil', '1234.5', 7, 'R$ 1.500'].map(toNumber)).toEqual([1234.5, 12000, 1234.5, 7, 1500]));
  it('marks the ones that were never read', () => {
    expect(unsupported('Você fez 12.345 views', 'total 12345')).toEqual([]);
    expect(unsupported('Você fez 98.765 views', 'total 12345')).toEqual([98765]);
  });
  it('marks a share that is wrong, not one that was read or can be worked out', () => {
    const read = 'YouTube: 36250 views, 36% do total; TikTok: 65250 views, 64% do total; total 101500';
    expect(unsupportedShares('YouTube: 36.250 (51% do total), TikTok 64%', read)).toEqual([51]);
    expect(unsupportedShares('Foram 1.500 views contra 1.000, 50% a mais', 'nada')).toEqual([]);
    expect(unsupportedShares('retenção de 72,4%', '{"rate":0.724}')).toEqual([]);
  });
  it('draws only what was read', () => {
    const args = { tipo: 'barras', titulo: 'Views', itens: [['TikTok', '812000'], ['Instagram', '301000']] };
    expect(ownCard(args, '812.000 e 301.000')).toMatchObject({ type: 'bars', items: [{ name: 'TikTok', value: 812000 }, { name: 'Instagram', value: 301000 }] });
    expect(() => ownCard(args, 'nada')).toThrow();
  });
  it('draws texts to copy, two sides and pros and cons', () => {
    expect(ownCard({ tipo: 'textos', titulo: 'Ganchos', itens: ['1. Ele sumiu', '- Ninguém viu'] }, '')).toMatchObject({ type: 'texts', items: [{ text: 'Ele sumiu' }, { text: 'Ninguém viu' }] });
    expect(ownCard({ tipo: 'comparar', titulo: 'x', itens: [['', 'A', 'B'], ['Views', '10', '20', 'b']] }, '')).toMatchObject({ type: 'versus', sides: ['A', 'B'], items: [{ label: 'Views', a: '10', b: '20', better: 'b' }] });
    expect(ownCard({ tipo: 'pros_contras', titulo: 'x', itens: [['pro', 'paga bem'], ['contra', 'dura pouco']] }, '')).toMatchObject({ good: ['paga bem'], bad: ['dura pouco'] });
  });
  it('puts scheduled posts on their days, one line for a clip on several networks', () => {
    const at = '2026-12-25T15:30:00.000Z';
    expect(cardsFor('list_posts', [{ scheduled_at: at, title: 'A', platform: 'tiktok' }, { scheduled_at: at, title: 'A', platform: 'instagram' }], { status: 'scheduled' })).toEqual([{ type: 'calendar', title: 'Agendados', items: [{ date: '2026-12-25', posts: [{ time: '12:30', title: 'A', platform: 'tiktok,instagram' }] }] }]);
  });
  it('names the best and the worst day apart, and leaves out a day not counted yet', () => {
    const daily = [5, 9, 2, 0].map((views, i) => ({ date: `2026-12-0${i + 1}`, views }));
    expect(textFor('get_metrics', { daily, byChannel: [] })).toContain('"day_with_most_views":{"date":"2026-12-02","views":9},"day_with_fewest_views":{"date":"2026-12-03","views":2}');
  });
  it('draws a plan with open tasks', () => expect(ownCard({ tipo: 'plano', titulo: 'Semana', itens: [['Postar', 'sexta, 18h']] }, '')).toMatchObject({ type: 'plan', items: [{ text: 'Postar', when: 'sexta, 18h', done: false }] }));
});

describe('answers that must rest on real numbers', () => {
  it('reads the videos though the question never says they are the owner\'s', () => {
    expect(readAhead('melhores vídeos do mês, o que eles têm em comum?')[0]).toEqual({ tool: 'list_video_analytics', args: { sort: 'against_usual', days: 30, limit: 6 } });
    expect(readAhead('melhores vídeos do mês', '', true)[0]!.args.sort).toBe('avg_watch_pct');
    expect(readAhead('quais os piores posts?')[0]!.tool).toBe('list_video_analytics');
    expect(readAhead('como estão as views esta semana')[0]!.tool).toBe('get_metrics');
    expect(readAhead('o que é retenção?')).toEqual([]);
  });

  it('notices an answer about the owner\'s numbers', () => {
    expect(claimsData('Aqui está o que as ferramentas mostram')).toBe(true);
    expect(claimsData('Os melhores vídeos do mês têm em comum o horário')).toBe(true);
    expect(claimsData('Um gancho bom começa pela tensão.')).toBe(false);
  });

  it('keeps a correction as a rule, without the scolding', () => {
    expect(lessonFrom('Tá errado, o que importa pra mim é retenção, não views')).toBe('A regra é: o que importa pra mim é retenção, não views.');
    expect(lessonFrom('Não, você errou. Posto às 18h', 'qual horário?')).toBe('Quando a pergunta for como "qual horário?", a regra é: posto às 18h.');
    expect(lessonFrom('errado')).toBe('A regra é: errado.');
  });

  it('never shows an id', () => {
    const id = 'cmy0eejmf000a7d8n69kxd5bx';
    expect(withoutIds(`O que têm em comum:\n- **Mesmo clip_id**: ${id}\n- Postados às 18h`)).toBe('O que têm em comum:\n- Postados às 18h');
    expect(withoutIds(`O clipe "Gol" (${id}) foi bem.`)).toBe('O clipe "Gol" foi bem.');
  });
});
