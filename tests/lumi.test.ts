/** Lumi's parts that need no model: what it reads first, which orders it hears, what it may do alone, and what it refuses to draw. */
import { describe, expect, it } from 'vitest';
import { asksToo, daysIn, orderIn, readAhead } from '@/agent/ahead';
import { ownCard, toNumber } from '@/agent/draw';
import { fold, NOTES, search } from '@/agent/knowledge';
import { unsupported, unsupportedShares } from '@/agent/present';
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
  ])('%s', (q, tool) => expect(orderIn(q)?.tool).toBe(tool));
  it.each(['Que horas eu devo postar?', 'Como postar no TikTok', 'Vale a pena fazer clipes de podcast?', 'Me dá 5 ganchos fortes para um corte de futebol', 'Quantos clipes eu favoritei?'])('%s is not one', (q) => expect(orderIn(q)).toBeNull());
  it('hears a question beside the order', () => {
    expect(asksToo('Por que falhou? Posta de novo')).toBe(true);
    expect(asksToo('favorita o meu melhor clipe')).toBe(false);
  });
});

describe('what it may do', () => {
  it('asks before anything that changes something', () => {
    const free = TOOLS.filter((t) => !needsYes(t.name, {})).map((t) => t.name);
    for (const name of ['post_clip', 'retry_post', 'schedule_review_item', 'delete_media', 'edit_clip', 'render_clip', 'create_project_from_link', 'copy_scheduled_posts', 'set_neuron', 'save_social_handles', 'import_media']) expect(free, name).not.toContain(name);
    expect(needsYes('viewx_goals', { monthly: 1 })).toBe(true);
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
  it('draws a plan with open tasks', () => expect(ownCard({ tipo: 'plano', titulo: 'Semana', itens: [['Postar', 'sexta, 18h']] }, '')).toMatchObject({ type: 'plan', items: [{ text: 'Postar', when: 'sexta, 18h', done: false }] }));
});
