/**
 * Deterministic title / description / hashtag generation.
 *
 * This is the fallback used in DEMO MODE and whenever an LLM call fails. It is
 * never "lorem ipsum": everything is derived from the clip's own transcript, so
 * the output is always about the actual content.
 */
import type { ClipCandidate, ContentFocus } from '@/types';
import { contentWords, extractKeywords, sentenceSplit, tokenize } from './linguistics';

function titleCase(s: string): string {
  const small = new Set(['a', 'an', 'the', 'and', 'or', 'but', 'of', 'in', 'on', 'at', 'to', 'for', 'is', 'as', 'with']);
  return s
    .split(' ')
    .filter(Boolean)
    .map((w, i) => (i > 0 && small.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

function truncateWords(s: string, maxWords: number): string {
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return s.trim();
  return `${words.slice(0, maxWords).join(' ').replace(/[,;:.\-]$/, '')}…`;
}

/**
 * Shorten to `maxWords` at a *clause* boundary rather than mid-thought.
 *
 * "There is only a series of experiments you are too…" reads as broken; cutting
 * at the preceding comma or conjunction gives "There is only a series of
 * experiments", which reads as a title. Only if no boundary exists do we fall
 * back to an ellipsis.
 */
function truncateAtClause(s: string, maxWords: number): string {
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return s.trim().replace(/[,;:\-]$/, '');

  const CONJUNCTIONS = new Set([
    'and', 'but', 'because', 'which', 'that', 'so', 'when', 'while', 'if', 'though', 'although',
    'since', 'as', 'or', 'nor', 'yet', 'then',
    'e', 'mas', 'porque', 'que', 'quando', 'enquanto', 'se', 'embora', 'ou', 'então',
    'y', 'pero', 'porque', 'cuando', 'mientras', 'si', 'aunque',
  ]);

  // Look for the last natural break inside the budget, but not so early that
  // the title becomes a fragment of two or three words.
  const minWords = Math.max(3, Math.floor(maxWords * 0.45));
  for (let i = Math.min(maxWords, words.length - 1); i >= minWords; i--) {
    const word = words[i];
    const previous = words[i - 1] ?? '';
    if (/[,;:]$/.test(previous)) {
      return words.slice(0, i).join(' ').replace(/[,;:\-]$/, '');
    }
    if (CONJUNCTIONS.has(word.toLowerCase().replace(/[^a-zà-ú]/gi, ''))) {
      return words.slice(0, i).join(' ').replace(/[,;:\-]$/, '');
    }
  }

  // No clause boundary in range. Cut at the budget, then walk back off any
  // trailing function words so the title ends on something meaningful:
  // "…a series of experiments you are too…" becomes "…a series of experiments…".
  return `${trimTrailingFunctionWords(words.slice(0, maxWords)).join(' ')}…`;
}

/** Words a title must never end on — they leave the reader mid-thought. */
const DANGLING_TAIL = new Set([
  'a','an','the','to','of','in','on','at','for','with','from','by','as','is','are','was','were',
  'be','been','am','and','or','but','so','that','this','these','those','it','its','you','your',
  'i','we','they','he','she','my','our','their','his','her','too','very','really','just','not',
  'no','do','does','did','have','has','had','will','would','can','could','should','more','most',
  'into','about','over','under','than','then','when','while','if','because','which','who','what',
  'um','uh','like',
  'e','de','da','do','em','no','na','um','uma','que','ou','mas','se','por','para','com','mais',
  'y','el','la','los','las','del','al','en','con','por','para','como','más',
]);

function trimTrailingFunctionWords(words: string[]): string[] {
  const out = [...words];
  // Never trim below three words — a two-word stub is worse than a dangle.
  while (out.length > 3) {
    const last = out[out.length - 1].toLowerCase().replace(/[^a-zà-ú']/gi, '');
    if (!last || DANGLING_TAIL.has(last)) out.pop();
    else break;
  }
  return out.map((w, i) => (i === out.length - 1 ? w.replace(/[,;:\-]$/, '') : w));
}

/** The strongest single sentence — long enough to be meaningful, not a fragment. */
export function pickHeadlineSentence(text: string): string {
  const sentences = sentenceSplit(text);
  if (!sentences.length) return truncateWords(text, 12);

  let best = sentences[0];
  let bestScore = -Infinity;
  for (const s of sentences) {
    const words = tokenize(s).length;
    if (words < 4) continue;
    // Prefer 6-16 word sentences that carry content words and hooks.
    const lengthFit = 1 - Math.min(1, Math.abs(words - 11) / 12);
    const content = contentWords(s).length / Math.max(1, words);
    const question = /\?/.test(s) ? 0.25 : 0;
    const secondPerson = /\b(you|your|voc[êe]|seu)\b/i.test(s) ? 0.2 : 0;
    const score = lengthFit * 0.5 + content * 0.4 + question + secondPerson;
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best.trim();
}

/** Closes a list that is short of subjects. In Portuguese: that is what the clips are in, and what the top posts use. */
const FOCUS_TAGS: Record<ContentFocus, string[]> = {
  auto: ['cortes'],
  education: ['curiosidades'],
  entertainment: ['humor'],
  interview: ['entrevista', 'cortes'],
  podcast: ['podcast', 'cortes'],
  motivation: ['mentalidade', 'motivacao'],
  product: ['negocios', 'empreendedorismo'],
  gameplay: ['gameplay', 'games'],
  vlog: ['vlog'],
};

/** Names said in the middle of a sentence ("Neymar", "Padre Fábio"), the ones said most first. */
function namesIn(text: string): string[] {
  const found = new Map<string, number>();
  for (const m of text.matchAll(/(?<=[\p{Ll},;]\s)\p{Lu}\p{Ll}{2,}(?:\s\p{Lu}\p{Ll}{2,}){0,2}/gu)) found.set(m[0], (found.get(m[0]) ?? 0) + 1);
  return [...found].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

/** Who the clip names, then what it talks about, then its genre. */
export function generateHashtags(text: string, focus: ContentFocus = 'auto', limit = 5): string[] {
  const base = FOCUS_TAGS[focus] ?? FOCUS_TAGS.auto;
  const flat = (k: string) => k.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
  const names = namesIn(text).map(flat).filter((k) => k.length >= 4 && k.length <= 24).slice(0, 3);
  const keywords = extractKeywords(text, 10).map(flat).filter((k) => k.length >= 4 && k.length <= 16);
  const own = [...new Set([...names, ...keywords.filter((k) => !names.some((n) => n.includes(k)))])].filter((k) => !base.includes(k));
  return [...own.slice(0, Math.max(1, limit - base.length)), ...base].slice(0, limit).map((k) => `#${k}`);
}

export function generateTitle(text: string, focus: ContentFocus = 'auto'): string {
  const headline = pickHeadlineSentence(text);
  const cleaned = headline
    // Strip a leading discourse marker — it never belongs in a title.
    .replace(
      /^(and|but|so|because|then|well|okay|ok|yeah|now|anyway|actually|basically|e|mas|então|bom|agora|na verdade)\b[,\s]*/i,
      '',
    )
    .replace(/[."'\s]+$/g, '')
    .trim();

  if (!cleaned) return 'Untitled clip';

  const short = truncateAtClause(cleaned, 10);
  if (!short) return 'Untitled clip';

  // Questions read well verbatim; statements read better in title case.
  if (short.endsWith('?')) return short.charAt(0).toUpperCase() + short.slice(1);
  const ellipsis = short.endsWith('…');
  return (titleCase(short.replace(/…$/, '')).slice(0, 80) + (ellipsis ? '…' : '')).trim();
}

export function generateHook(text: string): string {
  const sentences = sentenceSplit(text);
  const opener = sentences[0] ?? text;
  return truncateWords(opener.trim(), 16);
}

/** One short line: the top posts never summarise the clip. */
export function generateDescription(text: string): string {
  const sentences = sentenceSplit(text);
  const line = sentences.find((x) => x.includes('?') && tokenize(x).length <= 14) ?? sentences.find((x) => tokenize(x).length >= 3) ?? text;
  return truncateWords(line.trim(), 14);
}

/** Explain, in one sentence, why this window was picked. */
export function generateReason(candidate: Pick<ClipCandidate, 'score' | 'start' | 'end'>): string {
  const bullets = candidate.score.highlights.slice(0, 3);
  const duration = Math.round(candidate.end - candidate.start);
  if (!bullets.length) return `A ${duration}s self-contained moment.`;
  const list =
    bullets.length === 1
      ? bullets[0].toLowerCase()
      : `${bullets.slice(0, -1).join(', ').toLowerCase()} and ${bullets[bullets.length - 1].toLowerCase()}`;
  return `Scored ${Math.round(candidate.score.total)}/100 for ${list} across ${duration}s.`;
}

export interface GeneratedMetadata {
  title: string;
  description: string;
  hook: string;
  hashtags: string[];
  keywords: string[];
}

export function generateMetadata(
  text: string,
  focus: ContentFocus = 'auto',
  documentFreq?: Map<string, number>,
  totalDocs = 1,
): GeneratedMetadata {
  const keywords = extractKeywords(text, 8, documentFreq, totalDocs);
  return {
    title: generateTitle(text, focus),
    description: generateDescription(text),
    hook: generateHook(text),
    hashtags: generateHashtags(text, focus),
    keywords,
  };
}

/** Term document-frequency across all candidates, for better keyword ranking. */
export function buildDocumentFrequency(texts: string[]): Map<string, number> {
  const df = new Map<string, number>();
  for (const t of texts) {
    for (const w of new Set(contentWords(t))) {
      df.set(w, (df.get(w) ?? 0) + 1);
    }
  }
  return df;
}
