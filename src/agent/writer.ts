/**
 * The answer while it is written. What the owner sees only ever grows: words
 * wait here until they are surely part of the answer, and never come back out.
 *
 * Cards found by the readings are offers. They stay out of sight until the
 * model names one ([[c2]] alone on a line) or, when it names none, the one
 * that fits the question best goes in after the first paragraph. Cards the
 * model drew itself always go in, and what waits for a tap closes the answer.
 */
import type { Card } from '@/lib/agent/cards';
import { fold } from './knowledge';
import { forPeople, lift, plain, rightDays, toYou } from './lift';
import { withoutIds } from './present';

export const isAction = (c: Card) => c.type === 'confirm' || c.type === 'claude' || c.type === 'lesson';

/** Offers shown in one answer, beside those the model drew. */
const OFFERS_MOST = 2;
/** Shorter than this and followed by a tool call, it was thinking aloud ("vou olhar..."). */
const SURE = 160;
const MARK = /\u0001(\d+)\u0001/;
const NAMED = /[ \t]*(?:\*\*|`)?\[{1,2}\s*c(\d{1,2})\s*\]{1,2}(?!\()(?:\*\*|`)?[ \t]*/gi;

/** A card written as words, "[cartão: Título: "texto"]", instead of drawn. */
export const FAKE = /^[ \t]*(?:[-*>][ \t]*)?\[(?:cart(?:ão|ao|ões|oes)|card|gráfico|grafico)\b[^\]\n]*\](?!\()[ \t]*\n?/gim;

/** Words of the model's own machinery: thoughts and calls written as text, whole or still open. */
export const spoken = (text: string) => text
  .replace(/<(think|tool_call|function)\b[^>]*>[\s\S]*?(<\/\1>|$)/g, '')
  .replace(/<\/?(?:think|tool_call|tool_response|function|parameter|im_start|im_end)\b[^>]*>/g, '')
  .replace(/<\|[^|]*\|>/g, '');

/** Calls a small model wrote as text instead of making them. */
export function callsIn(text: string): Array<{ function: { name: string; arguments: Record<string, unknown> } }> {
  const out: Array<{ function: { name: string; arguments: Record<string, unknown> } }> = [];
  for (const m of text.matchAll(/<tool_call>\s*(\{[\s\S]*?\})\s*(?:<\/tool_call>|$)/g)) {
    try {
      const c = JSON.parse(m[1]!) as { name?: string; arguments?: Record<string, unknown> };
      if (c.name) out.push({ function: { name: c.name, arguments: c.arguments ?? {} } });
    } catch { /* Cut in the middle: nothing to run. */ }
  }
  for (const m of text.matchAll(/<function=([\w-]+)>([\s\S]*?)<\/function>/g)) {
    const args: Record<string, unknown> = {};
    for (const p of m[2]!.matchAll(/<parameter=([\w-]+)>\s*([\s\S]*?)\s*<\/parameter>/g)) {
      try { args[p[1]!] = JSON.parse(p[2]!); } catch { args[p[1]!] = p[2]!; }
    }
    out.push({ function: { name: m[1]!, arguments: args } });
  }
  return out;
}

/** A small model can fall into saying the same line for ever. */
export function looping(text: string): boolean {
  const lines = text.split('\n').slice(0, -1).map((l) => l.trim()).filter((l) => l.length > 30 && !/^\|?[\s|:-]+$/.test(l));
  const last = lines.at(-1);
  return Boolean(last) && lines.filter((l) => l === last).length > 1;
}

const KINDS: Record<string, string> = {
  figures: 'números', line: 'gráfico de linha', lines: 'linhas', bars: 'barras', columns: 'colunas', share: 'pizza', table: 'tabela', list: 'lista', gallery: 'capas dos vídeos', people: 'ranking', versus: 'comparação', heat: 'mapa de horários', calendar: 'agenda', progress: 'metas', change: 'antes e agora',
};

/** Which card answers the question at a glance. */
const FITS: Array<[RegExp, Card['type'][]]> = [
  [/\b(hora|horario|horarios|que dia|melhor dia)\b/, ['heat']],
  [/\b(cai\w*|queda|cresc\w*|subi\w*|diminu\w*|aument\w*|mais que|menos que|comparad\w*|mes passado|semana passada)\b/, ['change', 'line']],
  [/\bpor dia\b|evolu|ao longo|historico/, ['line']],
  [/\b(qual|quais|cada|que) redes?\b|\bpor rede\b|\bcanais\b/, ['share', 'bars']],
  [/\bcontra\b|\bcomparad?\w*\b|\bversus\b|@\w/, ['versus', 'people', 'bars']],
  [/\bem comum|padrao|funciona|duracao|segundos|hashtag|gancho/, ['bars', 'gallery']],
  [/\b(ranking|posicao|quem|clipador\w*|rival)\b/, ['people', 'figures']],
  [/\bcampanhas?\b/, ['list', 'table']],
  [/\b(metas?|falta)\b/, ['progress']],
  [/\bagend|\bproxim|\bsemana que vem|cronograma/, ['calendar', 'list']],
  [/\b(melhor\w*|pior\w*|top|mais vist\w*|recorde|videos?|clipes?|posts?|falh\w*)\b/, ['gallery', 'list']],
  [/\bquant|\bcomo (foram|foi|esta|estao|ta|vai)\b|resumo|total|\bviews\b/, ['figures', 'line']],
];

export function bestOffer(question: string, offers: Card[]): number {
  const q = fold(question);
  for (const [words, types] of FITS) {
    if (!words.test(q)) continue;
    for (const t of types) { const i = offers.findIndex((c) => c.type === t); if (i >= 0) return i; }
  }
  return offers.length ? 0 : -1;
}

export class Answer {
  /** Cards in the answer, in the order they went in. Their place in the text is a mark in `kept` or in the draft. */
  readonly cards: Card[] = [];
  private kept = '';
  private draft = '';
  private open = false;
  private offers: Card[] = [];
  /** Offer number to its index in `cards`. */
  private placed = new Map<number, number>();
  private queue: Card[] = [];
  private actions: Card[] = [];
  /** Where in the draft the cards nobody named went in. */
  private cut: { at: number; marks: string } | null = null;

  /** Cards the model wrote as words, by where the first of them stands in the draft. */
  private written = new Map<number, number>();

  /** Cards made of what the model typed in this round (lift.ts), by their key. */
  private lifted = new Map<string, number>();

  constructor(private question: string, private evidence: () => string) {}

  // --- Cards ---

  /** Cards the answer may use, and how the model calls them. */
  offer(cards: Card[]): string {
    const names = cards.map((c) => {
      const same = this.offers.findIndex((o) => o.type === c.type && o.title === c.title);
      if (same >= 0 && !this.placed.has(same)) this.offers[same] = c;
      return `[[c${(same >= 0 ? same : this.offers.push(c) - 1) + 1}]] ${KINDS[c.type] ?? c.type}: ${c.title ?? ''}`;
    });
    return names.length ? `\nCartões que você pode pôr na resposta: ${names.join('; ')}` : '';
  }
  /** A card the model drew, or one that waits for a tap. */
  add(card: Card): void {
    if (isAction(card)) { this.actions.push(card); return; }
    // Drawn after the owner began reading: it goes under what is there.
    if (!this.empty) { if (this.cards.length < 5) this.kept += this.place(card); return; }
    const same = this.queue.findIndex((c) => c.type === card.type && c.title === card.title);
    if (same >= 0) this.queue[same] = card;
    else if (this.queue.length < 3) this.queue.push(card);
  }
  /** Everything the turn made, shown or not. */
  get made(): Card[] { return [...this.cards, ...this.queue, ...this.actions]; }
  get waiting(): Card[] { return this.actions; }

  private place(card: Card): string { return `\n\n\u0001${this.cards.push(card) - 1}\u0001\n\n`; }
  /** The cards that go in by themselves: what the model drew, else the offer that fits, if none is in yet. */
  private due(): string {
    if (this.queue.length) return this.queue.splice(0).map((c) => this.place(c)).join('');
    if (this.cards.length || !this.offers.length) return '';
    const n = bestOffer(this.question, this.offers);
    const mark = this.place(this.offers[n]!);
    this.placed.set(n, this.cards.length - 1);
    return mark;
  }

  // --- Words ---

  /** The words of this round so far. They show only once `sure`. */
  write(text: string, sure: boolean): void {
    this.draft = text;
    const said = spoken(text);
    if (!this.open && (sure || (said.trim().length >= SURE && !/^\s*(vou|deixa|deixe|um momento|primeiro,? (vou|preciso)|preciso)\b/i.test(said)))) this.open = true;
  }
  /** Are words of this round already in front of the owner? */
  get shown(): boolean { return this.open; }
  /** What was written this round stays, if it was shown; the next round goes on under it. */
  close(keep: boolean): void {
    if (keep) this.open = true;
    if (this.open) {
      this.kept = [this.kept, this.words(true)].filter((x) => x.trim()).join('\n\n');
    }
    this.draft = '';
    this.open = false;
    this.cut = null;
    this.written.clear();
    this.lifted.clear();
  }
  get empty(): boolean { return !this.kept.replace(new RegExp(MARK, 'g'), '').trim(); }

  private words(whole: boolean): string {
    let t = spoken(this.draft);
    // A half-written word may still turn out to be a link, an id or the name of a card.
    if (!whole) t = t.slice(0, Math.max(t.lastIndexOf(' '), t.lastIndexOf('\n')) + 1).replace(/\[{1,2}[^\]\n]*$/, '');
    t = this.unfake(lift(t, { whole, question: this.question, evidence: this.evidence(), has: (type) => this.has(type) }, (key, card) => this.put(key, card)));
    if (!this.cut) {
      // After the first paragraph, unless the model names a card there itself.
      const m = [...t.matchAll(/[^:\s]\s*\n\s*\n\s*(?=\S\S)/g)].find((x) => !/^\s*(#|\*\*[^*]+\*\*:?\s*$)/.test(t.slice(t.lastIndexOf('\n', x.index) + 1, x.index + 1)));
      const next = m && t.slice(m.index + m[0].length);
      if (m && next && next.length > 5 && !/^(?:\*\*|`)?(\[{1,2}\s*c\d|\u0001)/.test(next)) this.cut = { at: m.index + m[0].length, marks: this.empty && !this.cards.length ? this.due() : '' };
      else if (m && next && next.length > 5) this.cut = { at: 0, marks: '' };
    }
    const c = this.cut;
    if (c?.marks) t = `${t.slice(0, c.at)}${c.marks}${t.slice(c.at)}`;
    const used = new Set<number>();
    return t.replace(NAMED, (_, name: string) => {
      const n = Number(name) - 1;
      const at = this.placed.get(n);
      if (at !== undefined) return used.has(n) || this.kept.includes(`\u0001${at}\u0001`) || c?.marks.includes(`\u0001${at}\u0001`) ? '' : (used.add(n), `\n\n\u0001${at}\u0001\n\n`);
      const card = this.offers[n];
      if (!card || this.placed.size >= OFFERS_MOST) return '';
      used.add(n);
      const mark = this.place(card);
      this.placed.set(n, this.cards.length - 1);
      return mark;
    });
  }

  /** Did the model draw one itself? Then the list beside it is only words. */
  private has(type: Card['type']): boolean {
    const own = new Set(this.lifted.values());
    return this.queue.some((c) => c.type === type) || this.cards.some((c, i) => c.type === type && !own.has(i));
  }
  private put(key: string, card: Card): string {
    const known = this.lifted.get(key);
    if (known === undefined) { const mark = this.place(card); this.lifted.set(key, this.cards.length - 1); return mark; }
    this.cards[known] = card;
    return `\n\n\u0001${known}\u0001\n\n`;
  }

  /** Texts it wrote as cards become one card to copy from; a card of nothing goes away. */
  private unfake(t: string): string {
    return t.replace(new RegExp(`(?:${FAKE.source}\\s*)+`, 'gim'), (group, at: number) => {
      const items = [...group.matchAll(/\[[^\]\n:]*:?\s*([^\]\n]*)\]/g)].flatMap((m) => {
        const said = /^(.*?)["“](.+)["”]\s*$/.exec(m[1]!);
        const note = said?.[1]!.replace(/[:\s-]+$/, '').trim();
        return said ? [{ text: said[2]!, ...(note ? { note } : {}) }] : [];
      });
      if (!items.length) return '\n';
      const card: Card = { type: 'texts', title: 'Para copiar', items };
      const known = this.written.get(at);
      if (known !== undefined) { this.cards[known] = card; return `\n\n\u0001${known}\u0001\n\n`; }
      const mark = this.place(card);
      this.written.set(at, this.cards.length - 1);
      return mark;
    });
  }

  /** The last words: cards nobody placed, then what waits for a tap. `plain` replaces an answer that has no words. */
  finish(plain?: string): void {
    this.close(true);
    if (this.empty && plain) this.kept = `${plain}${this.kept}`;
    this.kept += this.due();
    for (const a of this.actions.splice(0)) this.kept += this.place(a);
  }

  /** Text without marks, and each card with the place in it where it belongs. */
  view(): { text: string; cards: Card[] } {
    const now = this.open ? this.words(false) : '';
    let text = '';
    const cards = [...this.cards];
    const parts = [this.kept, now].filter((x) => x.trim()).join('\n\n').split(new RegExp(MARK));
    parts.forEach((part, i) => {
      if (i % 2) { cards[Number(part)] = { ...cards[Number(part)]!, at: text.length }; return; }
      const words = this.tidy(part).replace(/\n{3,}/g, '\n\n').trim();
      if (words) text += `${text ? '\n\n' : ''}${words}`;
    });
    return { text, cards };
  }

  private tidy(text: string): string {
    const evidence = this.evidence();
    const said = forPeople(plain(text));
    // Unless the question itself is about some owner.
    return withoutIds(rightDays(/\b(donos?|usuarios?)\b/.test(fold(this.question)) ? said : toYou(said)))
      .replace(/ ?\(`?(?:avg_watch_pct|engagement_pct|against_usual|avg_watch_sec|views_per_post)`?\)/g, '')
      .replace(/\*?`?\bagainst_usual\b`?\*?/g, 'desempenho contra o normal')
      .replace(/`?\bavg_watch_pct\b`?/g, 'retenção')
      .replace(/`?\bengagement_pct\b`?/g, 'engajamento')
      .replace(/(?:BRL|R\$)?\s*(\d[\d.]*(?:,\d+)?)\s*BRL\b/g, 'R$ $1')
      .replace(/https?:\/\/[^\s)>\]]+/g, (u) => (evidence.includes(u.replace(/[.,;]+$/, '')) ? u : '(link não confirmado)'));
  }
}
