/**
 * What a small model writes as words when it should have drawn it: a call to `desenhar` typed into the answer, or a
 * plain list of hooks, a script or steps. Here it becomes the card it was meant to be, item by item as it is
 * written, so the shape of the answer does not depend on the model remembering the tool.
 */
import type { Card } from '@/lib/agent/cards';
import { ownCard } from './draw';
import { fold } from './knowledge';

/** Put a card where words stood. The same `key` changes the card already there. */
type Put = (key: string, card: Card) => string;

const TYPES: Record<string, string> = {
  texts: 'textos', plan: 'plano', script: 'roteiro', steps: 'passos', versus: 'comparar', change: 'antes_depois', verdict: 'pros_contras', matrix: 'prioridade', choices: 'opcoes', timeline: 'linha_do_tempo',
  funnel: 'funil', gauge: 'medidor', bars: 'barras', columns: 'colunas', line: 'linha', lines: 'linhas', share: 'pizza', pie: 'pizza', table: 'tabela',
};
const KNOWN = new Set([...Object.values(TYPES), 'post']);

/** Where the bracket opened at `from` closes, or -1 while it is still open. Brackets in quotes are words. */
function closes(t: string, from: number): number {
  let deep = 0;
  let quote = '';
  for (let i = from; i < t.length; i++) {
    const c = t[i]!;
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"') quote = c;
    else if ('{[('.includes(c)) deep++;
    else if ('}])'.includes(c) && --deep === 0) return i + 1;
  }
  return -1;
}

/** `desenhar({...})`, `desenhar(tipo="textos", ...)`, `{"tipo": ...}` or `{"name": "desenhar", "arguments": {...}}`, as the tool's arguments. */
function argsOf(raw: string): Record<string, unknown> | null {
  const body = raw.replace(/^desenhar\s*/, '').trim();
  const tries = [body, body.replace(/^\(\s*|\s*\)$/g, ''), `{${body.replace(/^\(\s*|\s*\)$/g, '').replace(/(^|,\s*)(tipo|titulo|itens|unidade)\s*[=:]\s*/g, '$1"$2":')}}`];
  for (const s of tries) {
    try {
      let v = JSON.parse(s) as Record<string, unknown>;
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const inner = v.arguments ?? v.desenhar ?? v.parameters;
      if (inner && typeof inner === 'object') v = inner as Record<string, unknown>;
      const said = fold(String(v.tipo ?? v.type ?? '')).replace(/ /g, '_');
      const tipo = TYPES[said] ?? said;
      if (KNOWN.has(tipo)) return { ...v, tipo, titulo: v.titulo ?? v.title, itens: v.itens ?? v.items ?? v.rows ?? v.points, unidade: v.unidade ?? v.unit };
    } catch { /* The next way to read it. */ }
  }
  return null;
}

const CALL = /(?:```[ \t]*\w*[ \t]*\n\s*)?(?:\bdesenhar\s*(?=\()|(?=\{\s*"(?:tipo|type|name|desenhar|titulo|title)"\s*:))/g;

/** Calls typed as words become their cards. One still being typed stays out of sight. */
function calls(t: string, whole: boolean, evidence: string, put: Put): string {
  let out = '';
  let at = 0;
  let n = 0;
  for (const m of t.matchAll(CALL)) {
    if (m.index < at) continue;
    const open = m.index + m[0].length;
    const end = closes(t, open);
    if (end < 0) {
      // A sentence that only names the tool has no bracket worth waiting for.
      const card = /^[({]\s*(?:\{|"|tipo|titulo)/.test(t.slice(open)) || t.slice(open).length < 12;
      if (card) return out + t.slice(at, m.index);
      continue;
    }
    const args = argsOf(`${m[0].includes('desenhar') ? 'desenhar' : ''}${t.slice(open, end)}`);
    if (!args) continue;
    let mark = '';
    try { mark = put(`call${n++}`, ownCard(args, evidence)); } catch { /* A card that says nothing true: not shown. */ }
    out += t.slice(at, m.index) + mark;
    at = end + (/^\s*(?:```)?/.exec(t.slice(end))?.[0].length ?? 0);
  }
  t = out + t.slice(at);
  // A block of code that has only begun may be a card too.
  return whole ? t : t.replace(/(^|\n)[ \t]*`{1,3}(?:json|js|python)?[ \t]*\n?\s*\{?\s*(?:"\w*"?)?\s*$/, '$1');
}

// --- Lists that are cards -------------------------------------------------------

type Shape = 'texts' | 'script' | 'steps' | 'plan';
const MAKES = /\b(escrev\w*|cri[ae]\w*|ger[ae]\w*|faz\w*|faca|mand[ae]\w*|(?:me )?d[ae]|suger\w*|sugest\w*|ideias?|mont[ae]\w*|quero|preciso|reescrev\w*|melhore|opcoes|\d+)\b/;

/** What the owner asked to receive, if it is something with a card of its own. */
export function shapeOf(question: string): Shape | null {
  const q = fold(question);
  if (/\broteiros?\b/.test(q)) return 'script';
  if (/\b(planos?|cronograma|planejamento|checklist|tarefas)\b/.test(q) && MAKES.test(q)) return 'plan';
  if (/\bpasso a passo\b|\btutorial\b|\bcomo (?:eu )?(?:faco|fazer|configur\w*|conect\w*|instal\w*|lig\w*|us\w*)\b/.test(q)) return 'steps';
  if (/\b(ganchos?|titulos?|legendas?|descric\w+|hooks?|frases?|bordoes|chamadas?|cta)\b/.test(q) && MAKES.test(q) && !/\b(qual|quais|funciona\w*|por que|melhor(es)?|media)\b/.test(q)) return 'texts';
  return null;
}

const ITEM = /^(\s*)(?:[-*•+]|\d{1,2}[.)])\s+(?:\[[ xX]\]\s*)?(.+)$/;
const SPAN = /^[[(]?\s*(\d+(?::\d\d)?\s*s?\s*(?:-|–|—|a|até)\s*\d+(?::\d\d)?\s*(?:s\b|seg\w*)?)\s*[\])]?\s*[:|–—-]?\s*/i;
const TIMED = (s: string) => { const m = SPAN.exec(bare(s)); return m && /s|:/.test(m[1]!) ? m : null; };
const bare = (s: string) => s.replace(/\*\*|__/g, '').trim();
const unquoted = (s: string) => s.trim().replace(/^["“”'‘]+|["“”'’]+$/g, '').trim();

/** One line of a list, as the text to copy and what is said about it. */
function parts(line: string, shape: Shape): { text: string; note?: string; when?: string } {
  const s = line.trim();
  if (shape === 'script') {
    const m = TIMED(s)!;
    const rest = bare(s).slice(m[0].length).split(/\s*\|\s*/).filter(Boolean);
    return { when: m[1]!.trim(), text: unquoted(rest[0] ?? '').replace(/^(?:fala|narra[cç][aã]o|voz)\s*:\s*["“]?/i, ''), ...(rest[1] ? { note: rest.slice(1).join(' · ') } : {}) };
  }
  const lead = /^\*\*(.+?)\*\*\s*[:–—-]?\s*(.*)$/s.exec(s);
  if (shape === 'steps') return lead && lead[2] ? { text: lead[1]!.replace(/:$/, ''), note: bare(lead[2]) } : { text: bare(s) };
  if (shape === 'plan') {
    const m = lead?.[2] ? [lead[0], lead[1]!.replace(/:$/, ''), lead[2]] : /^((?:segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|hoje|amanh[aã]|dia \d+|semana \d+|\d{1,2}\/\d{1,2})[^:–—]{0,24})\s*[:–—]\s*(.+)$/is.exec(s);
    return m ? { when: bare(m[1]!), text: bare(m[2]!) } : { text: bare(s) };
  }
  // "Curiosidade: "Ele não sabia"" or ""Ele não sabia" (abre uma pergunta)": the quoted words are the text.
  const quoted = /["“]([^"”]{6,})["”]/.exec(s);
  if (quoted) {
    const note = bare(`${s.slice(0, quoted.index)} ${s.slice(quoted.index + quoted[0].length)}`).replace(/^[\s:–—(-]+|[\s:–—)-]+$/g, '').trim();
    return { text: quoted[1]!.trim(), ...(note ? { note } : {}) };
  }
  if (lead?.[2] && lead[1]!.length <= 40) return { text: unquoted(bare(lead[2])), note: lead[1]!.replace(/:$/, '') };
  return { text: unquoted(bare(s)) };
}

const TITLES: Record<Shape, string> = { texts: 'Para copiar', script: 'Roteiro', steps: 'Passo a passo', plan: 'Plano' };
function make(shape: Shape, title: string, all: ReturnType<typeof parts>[]): Card {
  const t = title || TITLES[shape];
  if (shape === 'script') return { type: 'script', title: t, items: all.map((p) => ({ when: p.when!, text: p.text, ...(p.note ? { note: p.note } : {}) })) };
  if (shape === 'plan') return { type: 'plan', title: t, items: all.map((p) => ({ text: p.text, ...(p.when ? { when: rightDays(p.when) } : {}), done: false })) };
  return { type: shape, title: t, items: all.map((p) => ({ text: p.text, ...(p.note ? { note: p.note } : {}) })) };
}

/** The first list of the kind the owner asked for becomes its card, growing with each line that ends. */
function lists(t: string, whole: boolean, shape: Shape, put: Put): string {
  const lines = t.split('\n');
  // The number of a line whose words have not come yet.
  if (!whole && /^\s*(?:[-•+|]|\d{1,2}[.)]?)?[\s*"“]*$/.test(lines.at(-1)!)) lines[lines.length - 1] = '';
  const table = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).filter(Boolean).join(' | ');
  const starts = (l: string): string | null => {
    if (shape === 'script') {
      const s = /^\s*\|/.test(l) ? table(l) : (ITEM.exec(l)?.[2] ?? l.replace(/^\s*#+\s*/, ''));
      return TIMED(s) ? s : null;
    }
    const m = ITEM.exec(l);
    return m && m[1]!.length < 2 ? m[2]! : null;
  };
  const first = lines.findIndex((l) => starts(l) !== null);
  if (first < 0) return lines.join('\n');
  const found: string[] = [];
  let last = first;
  for (let i = first; i < lines.length; i++) {
    const l = lines[i]!;
    const s = starts(l);
    if (s !== null) { found.push(s); last = i; continue; }
    if (!l.trim()) continue;
    // What is said under a line belongs to it; anything else after a blank one ends the list.
    if (/^\s{2,}\S/.test(l) || lines[i - 1]?.trim()) { if (!/^\s*(#|\|)/.test(l)) { found[found.length - 1] += ` ${ITEM.exec(l)?.[2] ?? l.trim()}`; last = i; continue; } }
    break;
  }
  const ended = whole || lines.slice(last + 1).some((l) => l.trim());
  const ready = ended || last < lines.length - 1 ? found : found.slice(0, -1);
  // One line alone is a sentence with a bullet, not a list.
  if (ended && found.length < 2) return t;
  // The table's own head goes with it.
  let from = first;
  if (/^\s*\|/.test(lines[first]!)) while (from > 0 && /^\s*\|/.test(lines[from - 1]!)) from--;
  const before = lines.slice(0, from);
  const head = /^\s*(?:#+\s*(.+)|\*\*([^*]+)\*\*:?)\s*$/.exec(before.findLast((l) => l.trim()) ?? '');
  const title = bare(head?.[1] ?? head?.[2] ?? '').replace(/:$/, '');
  if (title) before.splice(before.findLastIndex((l) => l.trim()));
  const items = ready.map((s) => parts(s, shape)).filter((p) => p.text);
  if (!items.length) return before.join('\n');
  return `${before.join('\n')}${put('list', make(shape, title, items))}${lines.slice(last + 1).join('\n')}`;
}

const FIELD = /^\s*(?:[-*•>]\s+|#+\s+)?\**\s*(t[ií]tulo|legenda|descri[cç][aã]o|hashtags?)\s*(?::\s*\**|\**\s*:|\**\s*$)\s*(.*)$/i;
/** "Legenda: ..." and "Hashtags: ..." under each other are one post, ready to copy. */
function post(t: string, put: Put): string {
  const lines = t.split('\n');
  const first = lines.findIndex((l) => FIELD.test(l));
  if (first < 0) return t;
  const said: Record<string, string> = {};
  let key = '';
  let i = first;
  for (; i < lines.length; i++) {
    const m = FIELD.exec(lines[i]!);
    if (m) { key = fold(m[1]!)[0]!; said[key] = m[2]!; continue; }
    // A field ends at the blank line after its words, unless another one comes next.
    if (!lines[i]!.trim() && said[key]?.trim()) {
      const next = lines.slice(i).findIndex((l) => l.trim());
      if (next < 0) { i = lines.length; break; }
      if (!FIELD.test(lines[i + next]!)) break;
    } else said[key] += `\n${lines[i]!}`;
  }
  const clean = (k: string) => unquoted(bare((said[k] ?? '').replace(/^\s*>\s?/gm, '')));
  // Tags typed as a heading, "# podcast", are tags all the same.
  const tags = (clean('h').replace(/#\s+/g, '#').match(/#[\p{L}\d_]+/gu) ?? []).slice(0, 15);
  const [text, body] = [clean('t'), clean('l') || clean('d')];
  if (!text && !body) return lines.slice(0, first).join('\n');
  return `${lines.slice(0, first).join('\n')}${put('post', { type: 'post', title: 'Post pronto', text, body, tags })}${lines.slice(i).join('\n')}`;
}
const WANTS_POST = /\b(legenda|titulo|descricao)\b.*\bhashtags?\b|\bhashtags?\b.*\b(legenda|titulo|descricao)\b/;

/** The words with the cards that were hiding in them taken out and put in place. */
export function lift(t: string, o: { whole: boolean; question: string; evidence: string; has: (type: Card['type']) => boolean }, put: Put): string {
  const out = calls(t, o.whole, o.evidence, put);
  if (WANTS_POST.test(fold(o.question)) && MAKES.test(fold(o.question))) return o.has('post') ? out : post(out, put);
  const shape = shapeOf(o.question);
  return shape && !o.has(shape) ? lists(out, o.whole, shape, put) : out;
}

const WEEK = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const DATED = /\b(domingo|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado)(?:-feira)?(\**\s*[(,]?\s*(?:dia\s+)?)(\d{1,2})\/(\d{1,2})(?!\/?\d)/gi;
/** A small model counts the days wrong: beside a date near today, the weekday is worked out here. */
export const rightDays = (text: string, now = new Date()) => text.replace(DATED, (whole, said: string, between: string, d: string, m: string) => {
  const near = [-1, 0, 1].map((y) => new Date(Date.UTC(now.getUTCFullYear() + y, Number(m) - 1, Number(d), 12))).find((t) => Math.abs(t.getTime() - now.getTime()) < 60 * 86_400_000);
  if (!near || near.getUTCDate() !== Number(d)) return whole;
  const day = WEEK[near.getUTCDay()]!;
  if (fold(day) === fold(said)) return whole;
  const name = whole.toLowerCase().includes('-feira') && /[1-5]/.test(String(near.getUTCDay())) ? `${day}-feira` : day;
  return `${/^\p{Lu}/u.test(said) ? name[0]!.toUpperCase() + name.slice(1) : name}${between}${d}/${m}`;
});

/** The owner has buttons, not functions: a call shown as an example goes, and a function's name becomes "do app". */
export const forPeople = (text: string) => text
  .replace(/(?:^[^\n]{0,60}(?:comando|exemplo|código|chamada)[^\n]{0,30}:\**[ \t]*\n+)?^[ \t]*```\w*[ \t]*\n\s*[a-z]+(?:_[a-z]+)+\([\s\S]*?(?:^[ \t]*```[ \t]*$|(?![\s\S]))/gim, '')
  .replace(/\b(funç(?:ão|ões)|ferramentas?|comandos?)\s+[*`"]*[a-z]+(?:_[a-z]+)+(?:\(\))?[*`"]*/gi, '$1 do app');

const WHO = String.raw`(?:dono|usu[aá]rio)(?!\p{L})(?!\s+(?:(?:d[aeo]s?|que)(?!\p{L})|@))`;
const you = (find: string) => new RegExp(`(?<!\\p{L})${find}\\s+${WHO}`, 'giu');
const SEU: Record<string, string> = { o: 'seu', a: 'sua', os: 'seus', as: 'suas' };
const YOURS = new RegExp(`(?<!\\p{L})(?:(os?|as?|dos?|das?|nos?|nas?)\\s+)(\\p{L}+)\\s+(?:do|deste)\\s+${WHO}`, 'giu');
const LIKE = (said: string, word: string) => (/^\p{Lu}/u.test(said) ? word[0]!.toUpperCase() + word.slice(1) : word);
/**
 * Lumi talks with the person, never about them: "os vídeos do dono" is "os seus vídeos", and "o dono quer" is "você quer".
 * The owner of something else ("o dono da página") stays.
 */
export const toYou = (text: string) => text
  .replace(YOURS, (_, article: string, thing: string) => `${article} ${SEU[article.toLowerCase().replace(/^[dn]/, '')]} ${thing}`)
  .replace(new RegExp(`(\\p{L}+)\\s+do\\s+${WHO}`, 'giu'), (_, thing: string) => {
    const word = `${/(?:a|ão|ade|gem)s?$|ões$/i.test(thing) ? 'sua' : 'seu'}${/s$/i.test(thing) ? 's' : ''}`;
    return `${LIKE(thing, word)} ${/^\p{Lu}\p{Ll}/u.test(thing) ? thing[0]!.toLowerCase() + thing.slice(1) : thing}`;
  })
  .replace(you('ao'), (s) => LIKE(s, 'a você')).replace(you('pelo'), (s) => LIKE(s, 'por você')).replace(you('no'), (s) => LIKE(s, 'em você'))
  .replace(you('o'), (s) => LIKE(s, 'você'));

// --- Marks of other languages ----------------------------------------------------

/** HTML and formulas, which neither the site nor the phone draws, in the marks both do. */
export function plain(text: string): string {
  return text.split(/(```[\s\S]*?(?:```|$))/).map((part, i) => (i % 2 ? part : part
    .replace(/<\/?(?:b|strong)>/gi, '**').replace(/<\/?(?:i|em)>/gi, '*')
    .replace(/^([^|\n]*)<br\s*\/?>/gim, '$1\n')
    .replace(/<li[^>]*>\s*/gi, '\n- ').replace(/<h([1-4])[^>]*>\s*/gi, (_, n: string) => `\n${'#'.repeat(Number(n))} `)
    .replace(/<\/?(?:p|div|ul|ol|h[1-6]|table|tr|section)\b[^>]*>/gi, '\n').replace(/<\/?(?:span|u|font|center|small|sub|sup|li|a|td|th|mark)\b[^>]*>/gi, '')
    .replace(/\$\$?([^$\n]*\\[a-z]+[^$\n]*)\$\$?/g, '$1').replace(/\\[()[\]]/g, '')
    .replace(/\\d?frac\{([^{}]*)\}\{([^{}]*)\}/g, '$1 / $2').replace(/\\(?:text|mathrm|mathbf|textbf)\{([^{}]*)\}/g, '$1')
    .replace(/\\times\b/g, '×').replace(/\\approx\b/g, '≈').replace(/\\cdot\b/g, '·').replace(/\\(?:rightarrow|to)\b/g, '→').replace(/\\([%$#&_])/g, '$1')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    // "##Título" and "** texto **" are read as plain text without this.
    .replace(/^(\s{0,3}#{2,4})(?=[^\s#\d])/gm, '$1 ')
    // A table without its ruler, or stuck to the sentence above.
    .replace(/(?:^[ \t]*\|.*\|[ \t]*(?:\n|$)){2,}/gm, (rows) => {
      const [head, next] = rows.split('\n');
      return /^\s*\|?[\s:|-]+\|?\s*$/.test(next!) ? rows : `${head}\n|${' --- |'.repeat(head!.trim().replace(/^\||\|$/g, '').split('|').length)}\n${rows.slice(head!.length + 1)}`;
    })
    // What follows a tip's first line is still the tip.
    .replace(/^([ \t]*>[ \t]*\[!.*\n)(?=[^\s>#|*•\d-])/gm, '$1> ')
    // Stars in pairs, close to their words: a side left alone in a line that has ended goes.
    .replace(/^.*\n?/gm, (l) => {
      if (l.split('**').length % 2 === 0) l = l.endsWith('\n') ? l.replace(/\*\*(?!.*\*\*)/, '') : l;
      const sides = l.split('**');
      return sides.map((s, i) => {
        if (i % 2 === 0) return s;
        // The last one is still being written.
        if (i === sides.length - 1) return `**${s}`;
        const said = s.trim();
        return said ? `${/^\s/.test(s) && /\S$/.test(sides[i - 1]!) ? ' ' : ''}**${said}**${/\s$/.test(s) && /^[\p{L}\d]/u.test(sides[i + 1]!) ? ' ' : ''}` : ' ';
      }).join('');
    }))).join('');
}
