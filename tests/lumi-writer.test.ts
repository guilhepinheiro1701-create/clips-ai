import { describe, expect, it } from 'vitest';
import type { Card } from '@/lib/agent/cards';
import { Answer, bestOffer, callsIn, looping, spoken } from '@/agent/writer';
import { ownCard } from '@/agent/draw';
import { rightDays } from '@/agent/lift';
import { over, together } from '@/agent/tools';

const bars = (title: string): Card => ({ type: 'bars', title, unit: 'whole', items: [{ name: 'a', value: 1 }] });
const confirm: Card = { type: 'confirm', title: 'Postar?', tool: 'post_clip', lines: [], status: 'waiting' } as unknown as Card;
/** Feeds the text a few letters at a time, as the model does, and returns every view on the way. */
function live(a: Answer, text: string, sure = false): string[] {
  const seen: string[] = [];
  for (let i = 4; i < text.length + 4; i += 4) { a.write(text.slice(0, i), sure); seen.push(a.view().text); }
  return seen;
}
const grows = (seen: string[]) => seen.every((t, i) => !i || t.startsWith(seen[i - 1]!.trimEnd()));
const LONG = 'Suas views subiram bastante no período que você perguntou, e quem puxou foi o TikTok, como já vinha acontecendo nas semanas anteriores a esta, com folga.';

describe('what the owner sees of an answer', () => {
  it('only grows, letter by letter, whatever is in it', () => {
    const a = new Answer('como vão as views?', () => '');
    a.offer([bars('Por rede'), { ...bars('Dias'), type: 'line' } as Card]);
    const seen = live(a, `${LONG} E mais.\n\n[[c1]]\n\nVeja a [Agenda](/plano) e o **horário**.\n\n- um\n- dois\n\n[[c9]]\n\nFim.`);
    expect(grows(seen)).toBe(true);
    expect(seen.join('')).not.toMatch(/\[\[|\u0001|c9/);
    a.close(true); a.finish();
    expect(a.view().text).toContain('Fim.');
    expect(a.view().cards).toHaveLength(1);
  });

  it('does not show thinking aloud before a call, nor a short answer until it is over', () => {
    const a = new Answer('x', () => '');
    expect(live(a, 'Vou olhar os números dos seus vídeos para responder isso direito.').join('')).toBe('');
    a.close(false);
    a.write('São 3.', true); a.close(true); a.finish();
    expect(a.view().text).toBe('São 3.');
  });

  it('puts a card where the model named it, once', () => {
    const a = new Answer('x', () => '');
    expect(a.offer([bars('Por rede'), bars('Duração')])).toContain('[[c2]] barras: Duração');
    a.write('Primeiro.\n\n[[c2]]\n\nDepois.\n\n[[c2]]', true); a.close(true); a.finish();
    const v = a.view();
    expect(v.text).toBe('Primeiro.\n\nDepois.');
    expect(v.cards.map((c) => [('title' in c ? c.title : ''), c.at])).toEqual([['Duração', 'Primeiro.'.length]]);
  });

  it('chooses the card that answers the question when none was named, and no more than one', () => {
    const offers: Card[] = [bars('Por duração'), { type: 'heat', title: 'Horários', unit: 'views', cells: [] } as unknown as Card];
    expect(bestOffer('Qual o melhor horário para postar?', offers)).toBe(1);
    const a = new Answer('Qual o melhor horário para postar?', () => '');
    a.offer(offers);
    a.write('Às 18h.\n\nPoste antes do jantar.', true); a.close(true); a.finish();
    expect(a.view().cards).toMatchObject([{ type: 'heat', at: 'Às 18h.'.length }]);
  });

  it('keeps what waits for a tap at the end, and never loses a drawn card', () => {
    const a = new Answer('x', () => '');
    a.add(confirm); a.add({ type: 'texts', title: 'Ganchos', items: [] } as unknown as Card);
    a.write('Aqui vão.\n\nEscolha um.', true); a.close(true); a.finish();
    expect(a.view().cards.map((c) => c.type)).toEqual(['texts', 'confirm']);
    expect(a.view().cards[1]!.at).toBe(a.view().text.length);
  });

  it('turns cards written as words into a card to copy from', () => {
    const a = new Answer('x', () => '');
    const seen = live(a, `${LONG}\n\n[cartão: Gancho que funciona (458x o normal): "Der errado, meu pai paga"]\n[cartão: Título: "Por que o meu pai?"]\n\nFim da história.`);
    expect(grows(seen)).toBe(true);
    a.close(true); a.finish();
    expect(a.view().text).toBe(`${LONG}\n\nFim da história.`);
    expect(a.view().cards).toMatchObject([{ type: 'texts', at: LONG.length, items: [{ text: 'Der errado, meu pai paga', note: 'Gancho que funciona (458x o normal)' }, { text: 'Por que o meu pai?', note: 'Título' }] }]);
  });

  it('answers with words even when the model only drew', () => {
    const a = new Answer('x', () => '');
    a.add(bars('A')); a.finish('Aqui está.');
    expect(a.view()).toMatchObject({ text: 'Aqui está.', cards: [{ title: 'A' }] });
  });

  it('keeps cards in their order while more arrive', () => {
    const a = new Answer('x', () => '');
    a.add(bars('A')); a.write(`${LONG} E segue.\n\nMais um parágrafo aqui embaixo.`, false);
    const first = a.view().cards;
    a.close(true); a.add(bars('B'));
    expect(first).toHaveLength(1);
    expect(a.view().cards.map((c) => 'title' in c && c.title)).toEqual(['A', 'B']);
  });
});

describe('words of the machine', () => {
  it('are taken out, whole or cut', () => {
    expect(spoken('<think>hum</think>Oi <tool_call>{"name":')).toBe('Oi ');
    expect(spoken('Oi<|im_end|>')).toBe('Oi');
  });
  it('are run when they were meant as calls', () => {
    expect(callsIn('<tool_call>{"name":"get_metrics","arguments":{"days":7}}</tool_call>')).toEqual([{ function: { name: 'get_metrics', arguments: { days: 7 } } }]);
    expect(callsIn('<function=x>\n<parameter=a>\n3\n</parameter>\n</function>')).toEqual([{ function: { name: 'x', arguments: { a: 3 } } }]);
  });
  it('stops a model that says the same line for ever', () => {
    const line = 'Poste mais vezes por semana no mesmo horário.\n';
    expect(looping(line + 'Outra coisa bem diferente aqui.\n' + line)).toBe(true);
    expect(looping('| a | b |\n|---|---|\n| 1 | 2 |\n')).toBe(false);
  });
});

describe('steps', () => {
  it('say what is being done, together, and what was done', () => {
    expect(together(['Lendo as views', 'Lendo os números dos vídeos', 'Lendo as views'])).toBe('Lendo as views e os números dos vídeos');
    expect(over('Lendo as views', true)).toBe('Li as views');
    expect(over('Lendo as views', false)).toBe('Não consegui ler as views');
  });
});

describe('the new drawings', () => {
  const draw = (tipo: string, itens: unknown[], evidence = '') => ownCard({ tipo, titulo: 'T', itens }, evidence);
  it('take the shape their page expects', () => {
    expect(draw('roteiro', [['0-3s', 'Olha isso', 'close no rosto']])).toMatchObject({ type: 'script', items: [{ when: '0-3s', text: 'Olha isso', note: 'close no rosto' }] });
    // As the model really sent it: every scene in one text, the last one cut short.
    const packed = `["0-3s", "Fala: 'Ninguém esperava.'", "Visual: Close no rosto."], ["3-10s", "Fala: 'Ele marcou [número] gols.'", "Visual: Montagem."], ["10-20s", "Fala: 'Mas o`;
    const scenes = [{ when: '0-3s', text: 'Ninguém esperava.', note: 'Close no rosto.' }, { when: '3-10s', text: 'Ele marcou [número] gols.', note: 'Montagem.' }];
    for (const itens of [packed, [packed], [[packed]]]) expect(draw('roteiro', itens as unknown[][])).toMatchObject({ items: [...scenes, { when: '10-20s' }] });
    expect(draw('roteiro', ['["0-3s","Oi","rosto"]', '["3-9s","Tchau"]'] as unknown as unknown[][])).toMatchObject({ items: [{ when: '0-3s', text: 'Oi', note: 'rosto' }, { when: '3-9s', text: 'Tchau' }] });
    expect(draw('roteiro', ['0-3s', 'Oi', 'rosto', '3-9s', 'Tchau'] as unknown as unknown[][])).toMatchObject({ items: [{ when: '0-3s', text: 'Oi', note: 'rosto' }, { when: '3-9s', text: 'Tchau' }] });
    expect(draw('textos', ['Um [valor] só', 'Neymar: o fim'] as unknown as unknown[][])).toMatchObject({ items: [{ text: 'Um [valor] só' }, { text: 'Neymar: o fim' }] });
    expect(draw('post', [['titulo', 'Gol'], ['legenda', 'Que gol'], ['hashtags', '#gol futebol'], ['rede', 'TikTok']])).toMatchObject({ type: 'post', text: 'Gol', body: 'Que gol', tags: ['#gol', '#futebol'], platform: 'tiktok' });
    expect(draw('passos', [['1. Abra a Agenda', 'lá em cima']])).toMatchObject({ type: 'steps', items: [{ text: 'Abra a Agenda' }] });
    expect(draw('prioridade', [['Série', 9, 0]])).toMatchObject({ type: 'matrix', items: [{ gain: 5 }] });
    expect(draw('opcoes', [['A'], ['B']])).toMatchObject({ type: 'choices' });
    expect(draw('linha_do_tempo', [['Hoje', 'Gravar']])).toMatchObject({ type: 'timeline', items: [{ when: 'Hoje' }] });
  });
  it('refuse numbers nobody read', () => {
    expect(() => draw('antes_depois', [['Views', 5000, 9000]])).toThrow(/não vieram/);
    expect(draw('antes_depois', [['Views', 5000, 9000]], 'views 5000 e 9000')).toMatchObject({ type: 'change', items: [{ before: 5000, now: 9000 }] });
    expect(draw('funil', [['Curtidas', 50], ['Views', 900]], '50 900')).toMatchObject({ type: 'funnel', items: [{ name: 'Views' }, { name: 'Curtidas' }] });
    expect(draw('linhas', [['', 'TikTok', 'YouTube'], ['01/12', 300, 400], ['02/12', 300, 400]], '300 400')).toMatchObject({ type: 'lines', columns: ['TikTok', 'YouTube'], items: [{ values: [300, 400] }, {}] });
    expect(draw('medidor', [['Meta', 700, 1000]], '700 1000')).toMatchObject({ type: 'gauge', items: [{ value: 700, max: 1000 }] });
  });
});

describe('cards the model typed instead of drawing', () => {
  /** Every state the owner sees, word by word. */
  const stream = (question: string, text: string, evidence = '') => {
    const a = new Answer(question, () => evidence);
    const seen = [];
    for (let i = 1; i <= text.length; i += 7) { a.write(text.slice(0, i), true); seen.push(a.view()); }
    a.write(text, true);
    a.finish();
    return { seen, end: a.view() };
  };
  const quiet = (seen: Array<{ text: string }>, word: RegExp) => expect(seen.filter((v) => word.test(v.text))).toEqual([]);

  it('turns a list of hooks into texts to copy, one by one', () => {
    const { seen, end } = stream('Me dá 3 ganchos de futebol', 'Aqui vão três:\n\n1. **Curiosidade:** "Ele não sabia que estava ao vivo"\n2. "Ninguém esperava esse gol" (abre um mistério)\n3. O goleiro fez o impossível\n\nO primeiro costuma prender mais.');
    expect(end.cards).toEqual([expect.objectContaining({ type: 'texts', items: [{ text: 'Ele não sabia que estava ao vivo', note: 'Curiosidade' }, { text: 'Ninguém esperava esse gol', note: 'abre um mistério' }, { text: 'O goleiro fez o impossível' }] })]);
    expect(end.text).toBe('Aqui vão três:\n\nO primeiro costuma prender mais.');
    const sizes = seen.map((v) => (v.cards[0] as { items?: unknown[] } | undefined)?.items?.length ?? 0);
    expect(sizes).toEqual([...sizes].sort((x, y) => x - y));
    quiet(seen, /goleiro|Curiosidade/);
  });
  it('leaves lists alone when the owner asked for something else', () => {
    const text = 'Dois motivos:\n\n- O horário mudou\n- O gancho demora';
    expect(stream('Por que minhas views caíram?', text).end).toMatchObject({ text, cards: [] });
    expect(stream('Quais ganchos funcionam melhor?', text).end.cards).toEqual([]);
  });
  it('reads a script from a list, headings or a table', () => {
    const want = [{ when: '0-3s', text: 'Olha isso' }, { when: '3-10s', text: 'Ele sumiu' }];
    for (const text of ['- **0-3s:** "Olha isso"\n- **3-10s:** "Ele sumiu"', '| Tempo | Fala |\n|---|---|\n| 0-3s | Olha isso |\n| 3-10s | Ele sumiu |', '**0-3s**: Olha isso\n\n**3-10s**: Ele sumiu']) {
      expect(stream('Escreve um roteiro', text).end).toMatchObject({ text: '', cards: [{ type: 'script', items: want }] });
    }
  });
  it('makes steps and plans', () => {
    expect(stream('Como faço para conectar o TikTok?', '1. **Abra os Ajustes**: no topo da tela\n2. Toque em Redes sociais').end.cards).toMatchObject([{ type: 'steps', items: [{ text: 'Abra os Ajustes', note: 'no topo da tela' }, { text: 'Toque em Redes sociais' }] }]);
    expect(stream('Monta um plano da semana', '### Semana\n- Segunda: postar o corte do gol\n- Terça, 18h: gravar').end).toMatchObject({ text: '', cards: [{ type: 'plan', title: 'Semana', items: [{ when: 'Segunda', text: 'postar o corte do gol', done: false }, { when: 'Terça, 18h', text: 'gravar' }] }] });
  });
  it('draws the calls it typed, and never shows their code', () => {
    const args = '{"tipo":"barras","titulo":"Views","itens":[["TikTok",800],["YouTube",300]]}';
    for (const call of [`desenhar(${args})`, `\`\`\`json\n${args}\n\`\`\``, `{"name":"desenhar","arguments":${args}}`, 'desenhar(tipo="barras", titulo="Views", itens=[["TikTok",800],["YouTube",300]])']) {
      const { seen, end } = stream('x', `Olha as redes agora.\n\n${call}\n\nO TikTok vai na frente.`, '800 300');
      expect(end).toMatchObject({ text: 'Olha as redes agora.\n\nO TikTok vai na frente.', cards: [{ type: 'bars', title: 'Views' }] });
      quiet(seen, /desenhar|tipo|```|\{|"/);
    }
    // Numbers nobody read: no card and no code.
    expect(stream('x', `Olha.\n\n${args}`).end).toEqual({ text: 'Olha.', cards: [] });
  });
  it('makes one post of a caption and its tags', () => {
    const { seen, end } = stream('Faz uma legenda e hashtags para um corte de podcast', 'Pronto para copiar:\n\n**Legenda:**\nNinguém te conta isso.\nVocê já tentou?\n\n**Hashtags:**\n# podcast #segredos\n\nPreencha e poste.');
    expect(end).toEqual({ text: 'Pronto para copiar:\n\nPreencha e poste.', cards: [{ type: 'post', title: 'Post pronto', text: '', body: 'Ninguém te conta isso.\nVocê já tentou?', tags: ['#podcast', '#segredos'], at: 19 }] });
    quiet(seen, /Legenda|Hashtags|segredos/);
    expect(stream('x', '#podcast #corte').end.text).toBe('#podcast #corte');
  });
  it('reads a post however the model packs it', () => {
    const want = { type: 'post', body: 'Olha isso', tags: ['#a', '#b'] };
    for (const itens of [[['legenda', 'Olha isso'], ['hashtags', '#a #b']], { legenda: 'Olha isso', hashtags: ['#a', '#b'] }, ['legenda', 'Olha isso', 'hashtags', '#a #b'], ['Legenda: Olha isso', 'Hashtags: #a #b'], [{ legenda: 'Olha isso', hashtags: '#a #b' }], ['Olha isso', '#a #b']]) {
      expect(ownCard({ tipo: 'post', titulo: 'T', itens }, '')).toMatchObject(want);
    }
    expect(ownCard({ tipo: 'post', titulo: 'T', legenda: 'Olha isso', hashtags: '#a #b' }, '')).toMatchObject(want);
    expect(() => ownCard({ tipo: 'post', titulo: 'T', itens: [] }, '')).toThrow();
  });
  it('puts the right weekday beside a date', () => {
    const now = new Date('2026-12-24T15:00:00Z');
    expect(rightDays('**Segunda-feira (25/12)**, terça, 26/12, quinta 31/12 e sexta 1/1', now)).toBe('**Sexta-feira (25/12)**, sábado, 26/12, quinta 31/12 e sexta 1/1');
    expect(rightDays('segunda 10/06 e segunda, 18h', now)).toBe('segunda 10/06 e segunda, 18h');
  });
  it('never teaches a function to somebody with buttons', () => {
    const { seen, end } = stream('Como posto?', 'Use a função **post_clip** com o clipe.\n\n**Exemplo de comando:**\n```\npost_clip(clip_id="x", platforms=["tiktok"])\n```\n\nDepois confirme.');
    expect(end.text).toBe('Use a função do app com o clipe.\n\nDepois confirme.');
    expect(seen.some((v) => /post_clip\(/.test(v.text))).toBe(false);
  });
  it('never shows the number of a line with no words yet', () => {
    const { seen } = stream('Como faço para conectar?', 'Assim:\n\n1. **Abra** os Ajustes\n2.  **"Toque** em Redes');
    expect(seen.filter((v) => /\d\.?\s*$|\*\*?$/.test(v.text))).toEqual([]);
  });
  it('speaks only the marks both apps draw', () => {
    const say = (t: string) => stream('x', t).end.text;
    expect(say('Foram <b>12 mil</b> views<br>em 3 dias')).toBe('Foram **12 mil** views\nem 3 dias');
    expect(say('Dá \\(3 \\times 4 = 12\\) e $\\frac{1}{2}$ e R$ 5 ou R$ 6')).toBe('Dá 3 × 4 = 12 e 1 / 2 e R$ 5 ou R$ 6');
    expect(say('##Resumo\n** forte ** aqui')).toBe('## Resumo\n**forte** aqui');
    expect(say('| Rede | Views |\n| TikTok | 10 |\n| YouTube | 5 |')).toBe('| Rede | Views |\n| --- | --- |\n| TikTok | 10 |\n| YouTube | 5 |');
    expect(say('> [!dica] Retenção\nFoque no gancho.\n\nFim')).toBe('> [!dica] Retenção\n> Foque no gancho.\n\nFim');
    expect(say('Um **perdido aqui\nfim')).toBe('Um perdido aqui\nfim');
    expect(say('Teve **473 mil views** no total, com média de **15 mil** por dia')).toBe('Teve **473 mil views** no total, com média de **15 mil** por dia');
    expect(say('*   **Total:** 10\n*   Um** dois **três')).toBe('*   **Total:** 10\n*   Um **dois** três');
  });
});
