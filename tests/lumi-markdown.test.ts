import { describe, expect, it } from 'vitest';
import { blocks, inline, settled } from '@/lib/agent/markdown';

describe('the markdown Lumi writes', () => {
  it('tells its blocks apart', () => {
    expect(blocks('## **Título**\nOi\ntudo\n\n- um\n  - dentro\n- [x] feito\n- [ ] falta\n\n2. dois\n\n---\n> frase\n\n> [!cuidado] Não poste\n> hoje\n```txt\na\n  b\n```\nFim')).toEqual([
      { kind: 'h', level: 2, text: 'Título' }, { kind: 'p', text: 'Oi\ntudo' },
      { kind: 'list', items: [{ text: 'um', depth: 0 }, { text: 'dentro', depth: 1 }, { text: 'feito', depth: 0, done: true }, { text: 'falta', depth: 0, done: false }, { text: 'dois', depth: 0, number: '2.' }] },
      { kind: 'rule' }, { kind: 'quote', text: 'frase' }, { kind: 'callout', tone: 'warn', title: 'Cuidado', text: 'Não poste\nhoje' }, { kind: 'code', lang: 'txt', text: 'a\n  b' }, { kind: 'p', text: 'Fim' },
    ]);
  });
  it('draws the quotes and the written cards of a real answer', () => {
    expect(blocks('> Termine com **pergunta**.\n>\n> *Pense: "e aí?"*\n\n> 💡 *Dica:* Se não tem, **faça**:\n> "Crie um clipe"\n[cartão: Título: "Por que?"]')).toEqual([
      { kind: 'quote', text: 'Termine com **pergunta**.' }, { kind: 'quote', text: '*Pense: "e aí?"*' },
      { kind: 'callout', tone: 'tip', title: 'Dica', text: 'Se não tem, **faça**:\n"Crie um clipe"' }, { kind: 'quote', text: 'Título: "Por que?"' },
    ]);
  });
  it('reads tables, and puts numbers on the right', () => {
    expect(blocks('| Rede | Views |\n|---|---|\n| TikTok | **1.200** |\n| YouTube |\n\nFim')).toEqual([
      { kind: 'table', head: ['Rede', 'Views'], rows: [['TikTok', '**1.200**'], ['YouTube', '']], right: [false, true] }, { kind: 'p', text: 'Fim' },
    ]);
  });
  it('reads marks inside a line, and leaves names_with_lines and 2 * 3 alone', () => {
    const kinds = (t: string) => inline(t).map((p) => p.kind);
    expect(kinds('**a** *b* ~~c~~ ==d== `e` [f](/plano)').filter((k) => k !== 'text')).toEqual(['bold', 'soft', 'strike', 'mark', 'code', 'link']);
    expect(kinds('meu_video_final 2 * 3 * 4')).toEqual(['text']);
    expect(inline('**a [b](/c)**')[0]).toMatchObject({ kind: 'bold', inside: [{ text: 'a ' }, { kind: 'link', href: '/c' }] });
  });
  it('never shows half a mark while the text arrives', () => {
    const text = '## Resumo\n\nSuas **views subiram** e a [Agenda](/plano) ajuda.\n\n- [ ] Postar `agora`\n\n| Rede | Views |\n|---|---|\n| TikTok | 1.200 |\n| YouTube | 900 |\n\n> [!dica] Poste ==cedo==.\n\nFim.';
    for (let i = 1; i <= text.length; i++) {
      const plain = blocks(settled(text.slice(0, i))).flatMap((b) => (b.kind === 'p' || b.kind === 'h' || b.kind === 'callout' ? inline(b.text) : b.kind === 'list' ? b.items.flatMap((x) => inline(x.text)) : [])).map((p) => ('text' in p ? p.text : '')).join('');
      expect(plain, text.slice(0, i)).not.toMatch(/[*#|`[\]]|==/);
    }
    expect(settled(text)).toBe(text);
  });
});
