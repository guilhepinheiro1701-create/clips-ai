/** The markdown Lumi writes, as data. Drawn by components/lumi/words.tsx here and by ui/LumiWords.kt on the phone, which must read it the same way. */

export type Inline =
  | { kind: 'text'; text: string; at: number }
  | { kind: 'bold' | 'soft' | 'strike' | 'mark'; inside: Inline[]; at: number }
  | { kind: 'code'; text: string; at: number }
  | { kind: 'link'; text: string; href: string; at: number };

export interface Item { text: string; depth: number; /** "2." for an ordered one. */ number?: string; /** A checklist has true or false. */ done?: boolean }
export type Block =
  | { kind: 'p'; text: string }
  | { kind: 'h'; text: string; level: number }
  | { kind: 'list'; items: Item[] }
  | { kind: 'quote'; text: string }
  | { kind: 'callout'; tone: 'tip' | 'warn' | 'info'; title: string; text: string }
  | { kind: 'code'; text: string; lang: string }
  | { kind: 'table'; head: string[]; rows: string[][]; right: boolean[] }
  | { kind: 'rule' };

const INLINE = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)|(https?:\/\/[^\s)]+)|\*(?!\s)([^*\n]+?)\*|~~(.+?)~~|==(.+?)==|(?<![\p{L}\d_])_(?!\s)([^_\n]+?)_(?![\p{L}\d_])/gu;

export function inline(text: string, from = 0): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push({ kind: 'text', text: text.slice(at, m.index), at: from + at });
    const [whole, bold, code, name, href, bare, soft, strike, mark, under] = m;
    const here = from + m.index;
    const inner = bold ?? strike ?? mark ?? soft ?? under;
    if (code !== undefined) out.push({ kind: 'code', text: code, at: here });
    else if (inner !== undefined) out.push({ kind: bold !== undefined ? 'bold' : strike !== undefined ? 'strike' : mark !== undefined ? 'mark' : 'soft', inside: inline(inner, here + (soft ?? under ? 1 : 2)), at: here });
    else out.push({ kind: 'link', text: name ?? bare!, href: href ?? bare!, at: here });
    at = m.index + whole.length;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at), at: from + at });
  return out;
}

const TONES: Record<string, ['tip' | 'warn' | 'info', string]> = {
  dica: ['tip', 'Dica'], tip: ['tip', 'Dica'], cuidado: ['warn', 'Cuidado'], atencao: ['warn', 'Atenção'], atenção: ['warn', 'Atenção'], warning: ['warn', 'Cuidado'], caution: ['warn', 'Cuidado'], importante: ['warn', 'Importante'], important: ['warn', 'Importante'], nota: ['info', 'Nota'], note: ['info', 'Nota'], info: ['info', 'Nota'],
};
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, ' '));
const RULER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/** "Dica:" said in a quote, with or without a lamp before it. */
const SAID = /^(?:\p{Extended_Pictographic}\uFE0F?\s*)?[*_]*(dica|cuidado|aten[çc][ãa]o|importante|nota)\s*:?[*_]*\s*:?[*_]*\s+/iu;
/** Answers from before 1.19 can hold cards written as words. */
const OLD_CARD = /^\s*\[cart[ãa]o:?\s*([^\]]+)\]\s*$/i;

export function blocks(source: string): Block[] {
  const lines = source.split('\n').map((l) => l.trimEnd()).flatMap((l) => { const c = OLD_CARD.exec(l); return c ? ['', `> ${c[1]}`, ''] : [l]; });
  const out: Block[] = [];
  let gap = true;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const last = out.at(-1);
    if (!line.trim()) { gap = true; continue; }
    const fence = /^\s*```\s*([\w-]*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i]!)) body.push(lines[i]!);
      out.push({ kind: 'code', lang: fence[1]!, text: body.join('\n') });
      gap = true;
      continue;
    }
    if (line.includes('|') && lines[i + 1]?.includes('-') && RULER.test(lines[i + 1]!)) {
      const head = cells(line);
      const ruler = cells(lines[i + 1]!);
      const rows: string[][] = [];
      i++;
      while (lines[i + 1]?.includes('|')) { const r = cells(lines[++i]!); rows.push(head.map((_, n) => r[n] ?? '')); }
      const numbers = (n: number) => n > 0 && rows.length > 0 && rows.every((r) => /^[+-]?(R\$\s*)?[\d.,]+\s*(%|x|s|mil|mi|bi|views)?$|^[-–]?$/i.test(r[n]!.replace(/\*/g, '').trim()));
      out.push({ kind: 'table', head, rows, right: head.map((_, n) => (/-:$/.test(ruler[n] ?? '') && !/^:/.test(ruler[n] ?? '')) || numbers(n)) });
      gap = true;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { if (last && last.kind !== 'rule') out.push({ kind: 'rule' }); gap = true; continue; }
    const head = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (head) { out.push({ kind: 'h', level: head[1]!.length, text: head[2]!.replace(/^\*\*([^*]+)\*\*$/, '$1') }); gap = true; continue; }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      const body = [quote[1]!];
      while (/^\s*>/.test(lines[i + 1] ?? '')) body.push(lines[++i]!.replace(/^\s*>\s?/, ''));
      const text = body.join('\n').trim();
      const tone = /^\[!\s*([\p{L}]+)\s*\]\s*:?\s*/u.exec(text);
      const known = tone && TONES[tone[1]!.toLowerCase()];
      if (tone) out.push({ kind: 'callout', tone: known?.[0] ?? 'info', title: known?.[1] ?? 'Nota', text: text.slice(tone[0].length).trim() });
      else {
        // Several thoughts in one quote: the ones that begin with "Dica:" stand on their own.
        for (const part of text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
          const said = SAID.exec(part);
          const [toneOf, title] = (said && TONES[said[1]!.toLowerCase().replace('ã', 'a').replace('ç', 'c')]) || [];
          if (said && toneOf) out.push({ kind: 'callout', tone: toneOf, title: title!, text: part.slice(said[0].length) });
          else out.push({ kind: 'quote', text: part });
        }
      }
      gap = true;
      continue;
    }
    const item = /^(\s*)(?:([-*•+])|(\d+)[.)])\s+(.+)$/.exec(line);
    if (item) {
      const check = /^\[([ xX])\]\s+(.+)$/.exec(item[4]!);
      const depth = Math.min(2, Math.floor(item[1]!.replace(/\t/g, '  ').length / 2));
      const it: Item = { text: check ? check[2]! : item[4]!, depth, ...(item[3] ? { number: `${item[3]}.` } : {}), ...(check ? { done: check[1] !== ' ' } : {}) };
      if (last?.kind === 'list') last.items.push(it); else out.push({ kind: 'list', items: [{ ...it, depth: 0 }] });
      gap = false;
      continue;
    }
    // A line under a list item belongs to it.
    if (last?.kind === 'list' && (/^\s{2,}/.test(line) || !gap)) last.items.at(-1)!.text += `\n${line.trim()}`;
    else if (last?.kind === 'p' && !gap) last.text += `\n${line.trim()}`;
    else out.push({ kind: 'p', text: line.trim() });
    gap = false;
  }
  return out;
}

/** Text still arriving, without the half of a mark at its end: a bold word is bold from its first letter, and a table waits for its first row. */
export function settled(text: string): string {
  if ((text.match(/^\s*```/gm)?.length ?? 0) % 2) return text;
  const lines = text.split('\n');
  // A row is whole once its line has ended.
  const ended = lines.at(-1) === '' && /^\s*\|/.test(lines.at(-2) ?? '');
  if (ended) lines.pop();
  let first = lines.length;
  while (first > 0 && /^\s*\|/.test(lines[first - 1]!)) first--;
  const table = lines.length - first;
  if (table) {
    if (!ended && !/\|\s*$/.test(lines.at(-1)!)) lines.pop();
    if (lines.length - first < 3) lines.length = first;
    return lines.join('\n');
  }
  let tail = lines.pop()!;
  if (/^\s*(#{1,6}|[-*•+]|\d{1,2}[.)]?|>|`{1,3}\w*|[-*_]{2,})?\s*$/.test(tail) || /^\s*>\s*\[[^\]]*$/.test(tail) || /^\s*[-*+]\s+\[.?(\]\s*)?$/.test(tail)) return lines.join('\n');
  tail = tail.replace(/\[[^\]\n]*(\]\([^)\n]*|\])?$/, '');
  // The first of two closing stars, tildes or signs.
  for (const mark of ['**', '~~', '==']) if (tail.endsWith(mark[0]!) && !tail.endsWith(mark) && tail.split(mark).length % 2 === 0) tail = tail.slice(0, -1);
  for (const mark of ['**', '`', '~~', '==']) {
    if (tail.split(mark).length % 2) continue;
    const cut = tail.lastIndexOf(mark);
    tail = tail.slice(cut + mark.length).trim() ? `${tail.trimEnd()}${mark}` : tail.slice(0, cut);
  }
  const [bullet = ''] = /^\s*[*+-]\s+/.exec(tail) ?? [];
  let said = tail.slice(bullet.length).replace(/(^|\s)[*_]+$/, '$1');
  const single = said.replace(/\*\*/g, '').match(/\*(?=\S)|(?<=\S)\*/g)?.length ?? 0;
  if (single % 2) said = `${said.trimEnd()}*`;
  return [...lines, bullet + said].join('\n');
}
