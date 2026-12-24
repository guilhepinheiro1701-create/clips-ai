/** Cards the model asks for itself. A chart is refused when a number in it was never read. */
import type { Card, Unit } from '@/lib/agent/cards';
import { fold } from './knowledge';
import { rightDays } from './lift';
import { amounts } from './present';

const UNITS: Unit[] = ['whole', 'pct', 'brl', 'sec', 'times'];

/** "1.234,5", "1234.5", "12 mil" or 12, as a number. */
export function toNumber(v: unknown): number {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/R\$|%|\s*views?|x$/gi, '').trim();
  const big = /mil|mi\b|k$/i.test(s) ? amounts(s)[0] : undefined;
  if (big !== undefined) return big;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
  return s ? Number(s.replace(',', '.')) : NaN;
}

const cell = (v: unknown) => String(v ?? '').slice(0, 120);

/** Small models send ["a",1], {"nome":"a","valor":1} or "a: 1" for the same thing. */
function row(v: unknown, words = false): unknown[] {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object') return Object.values(v);
  // In a hook or a step, a colon is part of the sentence.
  const m = (words ? /^(.*?)\s*\|\s*(.+)$/ : /^(.*?)\s*[:|]\s*(.+)$/).exec(String(v));
  return m ? [m[1], m[2]] : [v];
}

/** Lists the model wrote as text: `["a", "b"], ["c", "d"]`, whole, cut short, or with a bracket missing. */
function listsIn(text: string): unknown[] | null {
  for (const whole of [text, `[${text}]`]) {
    try { const v: unknown = JSON.parse(whole); if (Array.isArray(v)) return whole === text || v.length > 1 ? v : Array.isArray(v[0]) ? v : null; } catch { /* Read piece by piece below. */ }
  }
  if (!/\[\s*"/.test(text)) return null;
  const rows: string[][] = [[]];
  // Brackets inside a quoted text belong to the text.
  for (const [piece, said] of text.matchAll(/"((?:[^"\\]|\\.)*)(?:"|$)|\]/g)) {
    if (piece === ']') rows.push([]);
    else rows.at(-1)!.push(said!.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1'));
  }
  return rows.filter((r) => r.length);
}

const SPAN = /^\s*\d+\s*s?\s*(?:-|–|a|até)\s*\d+\s*(?:s|seg\w*)?\s*$/i;

/** The items as rows, however they were packed. */
function unpack(raw: unknown): unknown[] {
  if (typeof raw === 'string') { const v = listsIn(raw); return v ? unpack(v) : raw.split('\n'); }
  if (!Array.isArray(raw)) return [];
  const rows = raw.flatMap((v: unknown) => {
    const only: unknown = Array.isArray(v) && v.length === 1 ? v[0] : v;
    const inside = typeof only === 'string' && /^\s*\[/.test(only) && only.includes('"') ? listsIn(only) : null;
    return inside ? (Array.isArray(inside[0]) ? inside : [inside]) : [v];
  });
  // One flat list of scenes: each time opens a row.
  if (rows.length > 2 && rows.every((r) => typeof r === 'string') && SPAN.test(rows[0] as string) && !SPAN.test(rows[1] as string)) {
    const scenes: string[][] = [];
    for (const r of rows as string[]) if (SPAN.test(r)) scenes.push([r]); else scenes.at(-1)!.push(r);
    return scenes;
  }
  return rows;
}

/** "Fala: 'Olha isso'" is the line and not its label. */
const said = (v: unknown) => {
  const t = String(v ?? '').trim().replace(/^(?:fala|narra[cç][aã]o|voz|visual|na tela|tela|imagem|texto)\s*:\s*/i, '').trim();
  return /^(['"“‘]).*['"”’]$/s.test(t) ? t.slice(1, -1).trim() : t;
};

/** The parts of a post, however they came: as pairs, as one object, one after the other or beside the title. */
function postParts(args: Record<string, unknown>): string[][] {
  const KEY = /^(t[ií]tulo|legenda|descri[cç][aã]o|texto|hashtags?|tags|rede|plataforma)$/i;
  const list = Array.isArray(args.itens) ? (args.itens as unknown[]) : [];
  const flat = list.flatMap((v) => (Array.isArray(v) ? (v as unknown[]) : [v]));
  const words = (v: unknown) => (Array.isArray(v) ? v.join(' ') : String(v ?? ''));
  const out: string[][] = [];
  for (const o of [args, args.itens, ...list]) {
    if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) if (KEY.test(k) && !(o === args && k === 'titulo')) out.push([k, words(v)]);
  }
  flat.forEach((v, i) => {
    if (typeof v !== 'string') return;
    const said = /^\s*\**(t[ií]tulo|legenda|descri[cç][aã]o|hashtags?|rede)\**\s*:\**\s*(.+)$/is.exec(v);
    if (said) out.push([said[1]!, said[2]!]);
    else if (KEY.test(v.trim()) && flat[i + 1] !== undefined) out.push([v.trim(), words(flat[i + 1])]);
  });
  if (out.some(([k]) => /^(t[ií]tulo|legenda|descri|texto)/i.test(k!))) return out;
  // Without names: tags are what is all tags, and the longest text is the caption.
  const texts = flat.filter((v): v is string => typeof v === 'string' && Boolean(v.trim()) && !KEY.test(v.trim()));
  const tags = texts.filter((v) => /^\s*(#\S+\s*)+$/.test(v));
  const rest = texts.filter((v) => !tags.includes(v)).sort((a, b) => b.length - a.length);
  return [...out, ...(tags.length ? [['hashtags', tags.join(' ')]] : []), ...(rest[0] ? [['legenda', rest[0]]] : []), ...(rest[1] ? [['titulo', rest[1]]] : [])];
}

export function ownCard(args: Record<string, unknown>, evidence: string): Card {
  const title = String(args.titulo ?? '').trim().slice(0, 100) || 'Resumo';
  const items = unpack(args.itens).map((v) => row(v, ['textos', 'passos', 'opcoes', 'plano'].includes(String(args.tipo)))).filter((r) => r.length && r.some((c) => String(c ?? '').trim())).slice(0, 31);
  const parts = args.tipo === 'post' ? postParts(args) : [];
  if (!items.length && !parts.length) throw new Error('itens está vazio. Mande uma lista de listas, como [["Segunda","1200"],["Terça","900"]].');
  const unit = UNITS.includes(args.unidade as Unit) ? (args.unidade as Unit) : 'whole';
  const seen = new Set((evidence.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(',', '.'))));
  amounts(evidence).forEach((n) => seen.add(n));
  const near = (n: number) => n <= 20 || [...seen].some((s) => Math.abs(s - n) <= Math.max(0.5, Math.abs(s) * 0.02));
  /** Numbers as numbers, all of them read somewhere. */
  const read = (values: unknown[]): number[] => {
    const all = values.map(toNumber);
    if (all.some((n) => !Number.isFinite(n))) throw new Error('Cada item precisa de um nome e um número.');
    const made = all.filter((n) => !near(n));
    if (made.length) throw new Error(`Estes números não vieram de nenhuma ferramenta: ${made.slice(0, 5).join(', ')}. Leia os dados primeiro.`);
    return all;
  };
  const noted = (r: unknown[], i: number) => (String(r[i] ?? '').trim() ? { note: String(r[i]).slice(0, 240) } : {});
  switch (args.tipo) {
    case 'linhas': {
      const [names, ...lines] = items;
      if (names!.length < 3 || lines.length < 2) throw new Error('Para linhas, a primeira linha é ["", "série A", "série B"] e cada outra é [data ou nome, valor de A, valor de B].');
      const width = Math.min(5, names!.length);
      const rows = lines.map((r) => ({ name: cell(r[0]), values: read(r.slice(1, width)) }));
      return { type: 'lines', title, unit, columns: names!.slice(1, width).map(cell), items: rows };
    }
    case 'antes_depois':
      return { type: 'change', title, unit, items: items.slice(0, 6).map((r) => { const [before, now] = read([r[1], r[2]]); return { name: cell(r[0]), before: before!, now: now! }; }) };
    case 'medidor':
      return { type: 'gauge', title, unit, items: items.slice(0, 4).map((r) => {
        const [value] = read([r[1]]);
        const max = Number.isFinite(toNumber(r[2])) && toNumber(r[2]) > 0 ? toNumber(r[2]) : 100;
        return { name: cell(r[0]), value: value!, max, ...noted(r, 3) };
      }) };
    case 'linha_do_tempo':
      return { type: 'timeline', title, items: items.slice(0, 12).map((r) => ({ when: cell(r[0]), text: String(r[1] ?? '').slice(0, 240), ...noted(r, 2) })) };
    case 'passos':
      return { type: 'steps', title, items: items.slice(0, 10).map((r) => ({ text: String(r[0] ?? '').replace(/^\s*(?:passo\s*)?\d+\s*[.):-]\s*/i, '').slice(0, 240), ...noted(r, 1) })) };
    case 'roteiro':
      return { type: 'script', title, items: items.slice(0, 14).map((r) => ({ when: cell(r[0]), text: said(r[1]).slice(0, 400), ...noted([said(r[2])], 0) })) };
    case 'post': {
      const say = (k: RegExp) => String(parts.find((r) => k.test(fold(r[0]!)))?.[1] ?? '').trim();
      const text = say(/^titulo/);
      const body = say(/^(legenda|descricao|texto)/);
      if (!text && !body) throw new Error('Para post, mande [["titulo","..."],["legenda","..."],["hashtags","#a #b"],["rede","tiktok"]].');
      const platform = fold(say(/^rede|^plataforma/)).split(/[ ,]/)[0];
      return { type: 'post', title, text: text.slice(0, 200), body: body.slice(0, 2200), tags: (say(/^hashtags?|^tags/).match(/#?[\p{L}\d_]+/gu) ?? []).slice(0, 15).map((t) => (t.startsWith('#') ? t : `#${t}`)), ...(platform ? { platform } : {}) };
    }
    case 'opcoes':
      if (items.length < 2) throw new Error('Mande pelo menos duas opções.');
      return { type: 'choices', title, items: items.slice(0, 6).map((r) => ({ text: String(r[0] ?? '').slice(0, 160), ...noted(r, 1) })) };
    case 'prioridade': {
      const five = (v: unknown) => Math.min(5, Math.max(1, Math.round(toNumber(v)) || 3));
      return { type: 'matrix', title, items: items.slice(0, 8).map((r) => ({ name: cell(r[0]), gain: five(r[1]), effort: five(r[2]) })) };
    }
    case 'tabela': {
      if (items.length < 2) throw new Error('A tabela precisa dos nomes das colunas na primeira linha e pelo menos mais uma linha.');
      const width = Math.min(5, items[0]!.length);
      return { type: 'table', title, columns: items[0]!.slice(0, width).map(cell), rows: items.slice(1).map((r) => Array.from({ length: width }, (_, i) => cell(r[i]))) };
    }
    case 'plano':
      return { type: 'plan', title, items: items.slice(0, 15).map((r) => ({ text: String(r[0] ?? '').slice(0, 240), ...(r[1] ? { when: rightDays(cell(r[1])) } : {}), done: false })) };
    case 'textos':
      return { type: 'texts', title, items: items.slice(0, 12).map((r) => ({ text: String(r[0] ?? '').replace(/^\s*(?:\d+[.)]|[-•])\s*/, '').slice(0, 600), ...(r[1] ? { note: cell(r[1]) } : {}) })) };
    case 'comparar': {
      const [head, ...lines] = items;
      if (!lines.length || head!.length < 3) throw new Error('Para comparar, a primeira linha é ["", "lado A", "lado B"] e cada outra é [o quê, valor de A, valor de B].');
      return { type: 'versus', title, sides: [cell(head![1]), cell(head![2])], items: lines.slice(0, 10).map((r) => ({ label: cell(r[0]), a: cell(r[1]) || '–', b: cell(r[2]) || '–', ...(/^[ab]$/i.test(String(r[3] ?? '')) ? { better: String(r[3]).toLowerCase() as 'a' | 'b' } : {}) })) };
    }
    case 'pros_contras': {
      const side = (r: unknown[]) => /^(contra|ruim|risco|-|n[aã]o)/i.test(String(r[0] ?? '').trim());
      const text = (r: unknown[]) => String(r[1] ?? r[0] ?? '').slice(0, 200);
      return { type: 'verdict', title, good: items.filter((r) => !side(r)).map(text).slice(0, 6), bad: items.filter(side).map(text).slice(0, 6) };
    }
    default: {
      const values = read(items.map((r) => r[1]));
      const points = items.map((r, i) => ({ name: cell(r[0]), value: values[i]! }));
      if (args.tipo === 'colunas') return { type: 'columns', title, unit, items: points.slice(0, 12) };
      if (args.tipo === 'funil') return { type: 'funnel', title, unit, items: [...points].sort((a, b) => b.value - a.value).slice(0, 6) };
      if (args.tipo === 'pizza') return { type: 'share', title, unit, items: points.filter((p) => p.value > 0).slice(0, 8) };
      if (args.tipo === 'linha') return { type: 'line', title, unit, points: points.map((p) => ({ date: p.name, value: p.value })) };
      return { type: 'bars', title, unit, items: points.slice(0, 12) };
    }
  }
}
