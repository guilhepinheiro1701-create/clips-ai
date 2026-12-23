/**
 * What Lumi has studied: short notes in Portuguese, found by words (BM25), so
 * a small model reads only the two or three that answer the question.
 *
 * A note is `## title | search words | certainty` and its text. Certainty is
 * said out loud: "plataforma" (the platform or the law says so), "estudo"
 * (somebody measured it), "pratica" (what works in the trade, not proven),
 * "app" (how ClipForge works). Facts were checked in December 2026.
 */
import app from './app';
import business from './business';
import craft from './craft';
import numbers from './numbers';
import platforms from './platforms';
import playbook from './playbook';
import seo from './seo';

export type Certainty = 'plataforma' | 'estudo' | 'pratica' | 'app';
export interface Note { theme: string; title: string; words: string; certainty: Certainty; text: string }

export function parseNotes(source: string): Note[] {
  const theme = /^# (.+)$/m.exec(source)?.[1]?.trim() ?? '';
  return source.split(/^## /m).slice(1).map((block) => {
    const [head = '', ...body] = block.split('\n');
    const [title = '', words = '', certainty = 'pratica'] = head.split('|').map((s) => s.trim());
    return { theme, title, words, certainty: certainty as Certainty, text: body.join(' ').replace(/\s+/g, ' ').trim() };
  });
}

export const NOTES: Note[] = [platforms, craft, playbook, seo, business, numbers, app].flatMap(parseNotes);

export const CERTAINTY: Record<Certainty, string> = {
  plataforma: 'regra ou informação da plataforma ou da lei',
  estudo: 'estudo ou levantamento de terceiros',
  pratica: 'prática de mercado, não é regra oficial',
  app: 'como o ClipForge funciona',
};

export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const STOP = new Set('a o e de do da dos das em no na nos nas um uma uns umas que para pra pro por com sem se eu me meu minha meus minhas voce seu sua seus suas ele ela isso esse essa este esta como qual quais quando onde quem mais muito ja ser tem ter foi era vou vai fazer faz posso pode quero sobre ate ou ao aos as os the is of and to nao sim oi ola lumi'.split(' '));

/** Folded words without the commonest Portuguese endings, so "ganchos" finds "gancho". */
export function terms(text: string): string[] {
  return (fold(text).match(/[a-z0-9]{2,}/g) ?? [])
    .filter((w) => !STOP.has(w))
    .map((w) => (w.length > 5 ? w.replace(/(coes|cao)$/, '').replace(/(ando|endo|indo|aram|eram|iram|ados|adas|idos|idas|ado|ada|ido|ida|ar|er|ir)$/, '') : w).replace(/(?<=.{3})(es|s)$/, '').replace(/(?<=.{3})[aeo]$/, ''));
}

const INDEX = NOTES.map((n) => {
  const count = new Map<string, number>();
  const add = (text: string, weight: number) => terms(text).forEach((t) => count.set(t, (count.get(t) ?? 0) + weight));
  add(n.title, 4);
  add(n.words, 3);
  add(n.text, 1);
  return { note: n, count, size: [...count.values()].reduce((a, b) => a + b, 0) };
});
const AVERAGE = INDEX.reduce((a, d) => a + d.size, 0) / INDEX.length;
const HOW_MANY = new Map<string, number>();
for (const d of INDEX) for (const t of d.count.keys()) HOW_MANY.set(t, (HOW_MANY.get(t) ?? 0) + 1);

export function search(query: string, limit = 3): Note[] {
  const wanted = [...new Set(terms(query))];
  const scored = INDEX.map((d) => {
    let score = 0;
    for (const t of wanted) {
      const f = d.count.get(t);
      if (!f) continue;
      const rare = Math.log(1 + (INDEX.length - HOW_MANY.get(t)! + 0.5) / (HOW_MANY.get(t)! + 0.5));
      score += (rare * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.size) / AVERAGE));
    }
    return { note: d.note, score };
  }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
  // Far behind the best answer is noise, and noise costs a small model.
  return scored.filter((s) => s.score >= scored[0]!.score * 0.45).slice(0, limit).map((s) => s.note);
}
