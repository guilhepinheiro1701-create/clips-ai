/** Cards the model asks for itself. A chart is refused when a number in it was never read. */
import type { Card, Unit } from '@/lib/agent/cards';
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
function row(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object') return Object.values(v);
  const m = /^(.*?)\s*[:|]\s*(.+)$/.exec(String(v));
  return m ? [m[1], m[2]] : [v];
}

export function ownCard(args: Record<string, unknown>, evidence: string): Card {
  const title = String(args.titulo ?? '').trim().slice(0, 100) || 'Resumo';
  let raw = args.itens;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = String(args.itens).split('\n'); } }
  const items = (Array.isArray(raw) ? raw : []).map(row).filter((r) => r.length && r.some((c) => String(c ?? '').trim())).slice(0, 31);
  if (!items.length) throw new Error('itens está vazio. Mande uma lista de listas, como [["Segunda","1200"],["Terça","900"]].');
  const unit = UNITS.includes(args.unidade as Unit) ? (args.unidade as Unit) : 'whole';
  switch (args.tipo) {
    case 'tabela': {
      if (items.length < 2) throw new Error('A tabela precisa dos nomes das colunas na primeira linha e pelo menos mais uma linha.');
      const width = Math.min(5, items[0]!.length);
      return { type: 'table', title, columns: items[0]!.slice(0, width).map(cell), rows: items.slice(1).map((r) => Array.from({ length: width }, (_, i) => cell(r[i]))) };
    }
    case 'plano':
      return { type: 'plan', title, items: items.slice(0, 15).map((r) => ({ text: String(r[0] ?? '').slice(0, 240), ...(r[1] ? { when: cell(r[1]) } : {}), done: false })) };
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
      const points = items.map((r) => ({ name: cell(r[0]), value: toNumber(r[1]) }));
      if (points.some((p) => !Number.isFinite(p.value))) throw new Error('Cada item precisa de um nome e um número.');
      const seen = new Set((evidence.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(',', '.'))));
      amounts(evidence).forEach((n) => seen.add(n));
      const near = (n: number) => n <= 20 || [...seen].some((s) => Math.abs(s - n) <= Math.max(0.5, Math.abs(s) * 0.02));
      const made = points.filter((p) => !near(p.value));
      if (made.length) throw new Error(`Estes números não vieram de nenhuma ferramenta: ${made.map((p) => p.value).slice(0, 5).join(', ')}. Leia os dados primeiro.`);
      if (args.tipo === 'pizza') return { type: 'share', title, unit, items: points.filter((p) => p.value > 0).slice(0, 8) };
      if (args.tipo === 'linha') return { type: 'line', title, unit, points: points.map((p) => ({ date: p.name, value: p.value })) };
      return { type: 'bars', title, unit, items: points.slice(0, 12) };
    }
  }
}
