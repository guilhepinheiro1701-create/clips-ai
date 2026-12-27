/**
 * Lightweight, dependency-free linguistic signals.
 *
 * These feed the virality scorer. They are intentionally simple and fully
 * deterministic so that scoring is reproducible and unit-testable — an LLM
 * layer sits *on top* of this (see `providers/`), it does not replace it.
 */

export const FILLER_WORDS = new Set([
  'um','uh','erm','hmm','like','you know','i mean','sort of','kind of','basically',
  'actually','literally','right','okay','ok','so yeah','anyway','er','ah',
  'né','tipo','então','assim','sabe','cara','tá','ééé',
]);

/**
 * Words that only clear the throat at the start of a clip — "so, um, então,
 * tipo" — before the sentence that matters. A clip opening on them loses the
 * first second, which is the one that decides whether anyone stays.
 */
export const LEAD_IN_WORDS = new Set([
  // Not "and/but/e/mas": a clip opening on those depends on what came
  // before, and cutting the word does not fix that (startsAbruptly does).
  'um', 'uh', 'erm', 'hmm', 'er', 'ah', 'eh', 'oh', 'so', 'well', 'okay', 'ok', 'alright', 'anyway', 'like', 'yeah',
  'né', 'tipo', 'então', 'entao', 'assim', 'aí', 'ai', 'bom', 'enfim', 'tá', 'ta', 'beleza', 'é', 'ééé', 'ahn', 'hã', 'hum',
]);

const bare = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/** Whether a word is only a lead-in (see LEAD_IN_WORDS). */
export function isLeadIn(word: string): boolean {
  return LEAD_IN_WORDS.has(bare(word));
}

/** The text without its leading lead-in words (at most four). */
export function stripLeadIn(text: string): string {
  const words = text.trim().split(/\s+/);
  let k = 0;
  while (k < 4 && k < words.length - 1 && isLeadIn(words[k])) k++;
  if (!k) return text.trim();
  // It is now the first word of the clip: read it as a sentence start.
  const rest = words.slice(k).join(' ');
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Words that signal an attention-grabbing opening. */
export const HOOK_MARKERS = [
  'here is','here\'s','the truth','nobody tells you','no one tells you','most people',
  'what if','why do','why does','how to','the secret','stop','never','always','biggest mistake',
  'i was wrong','listen','let me tell you','imagine','the problem with','the reason',
  'you need to','you have to','this is why','the one thing','three things','the first thing',
  'ninguém te conta','a verdade','o segredo','pare de','você precisa','por que','você sabia','sabe quanto',
  'o maior','a maior','o pior','a pior','o melhor','eu nunca','eu odeio','eu perdi','me chamou','me ligou',
  'imagina','olha isso','duvido','prova','quem é','qual é','quanto custa','foi preso','morreu','ele falou',
];

/** Words carrying emotional charge, positive or negative. */
export const EMOTION_WORDS = [
  'love','hate','amazing','incredible','terrible','awful','shocked','scared','afraid',
  'excited','furious','heartbroken','proud','ashamed','desperate','beautiful','painful',
  'brutal','insane','crazy','unbelievable','devastating','thrilled','obsessed','terrifying',
  'wonderful','horrible','fantastic','disaster','miracle','nightmare','dream',
  'incrível','terrível','apaixonado','medo','orgulho','maravilhoso','horrível','sonho','chorei','chorando','chorou',
  'raiva','ódio','odeio','absurdo','bizarro','loucura','maluco','desespero','desesperado','vergonha','nojo','saudade',
  'assustador','sofri','sofreu','morrer','matar','inacreditável','caraca','caramba','kkk','risos',
];

/** Words that mark a reveal, twist or counter-intuitive claim. */
export const SURPRISE_WORDS = [
  'actually','surprisingly','turns out','but then','however','plot twist','unexpected',
  'nobody expected','shocking','counterintuitive','the opposite','wrong','myth','misconception',
  'you would think','believe it or not','the catch','except','ironically',
  'na verdade','surpreendente','acontece que','porém','inesperado','mito','ao contrário','do nada','só que','descobri',
  'ninguém sabia','eu não sabia','não acredito','sério','como assim','mentira','pior que','quem diria','de repente',
];

/** Words that mark a conclusion / payoff. */
export const PAYOFF_WORDS = [
  'so the lesson','the takeaway','that is why','that\'s why','in the end','the result',
  'ultimately','so what i learned','the point is','bottom line','conclusion','finally',
  'and that changed','which means','so if you','remember this',
  'a lição','no final','o resultado','ou seja','portanto','lembre-se','a conclusão','por isso que','foi aí que',
  'aí eu falei','aí ele falou','e foi assim','resumindo','moral da história','desde então',
];

/** Words that signal a shift to a new topic. */
export const TOPIC_SHIFT_WORDS = [
  'now,','next,','moving on','another thing','let\'s talk about','speaking of','on the other hand',
  'second','third','also,','by the way','which brings me to','switching gears',
  'agora','a seguir','outra coisa','vamos falar','por outro lado','segundo','terceiro',
];

/** Openings that make a clip feel like it started mid-sentence. */
export const DANGLING_OPENERS = [
  'and','but','so','because','which','that','then','or','also','however','therefore',
  'e','mas','então','porque','que','ou','também','portanto','aí','daí','pois','inclusive','só','nisso','senão',
];

/** Terms that carry concrete information — numbers, comparisons, specifics. */
export const INFO_MARKERS = [
  'percent','%','million','billion','thousand','dollars','years','study','research','data',
  'according to','for example','step','first','second','third','because','the reason',
  'method','framework','strategy','process','formula','rule',
  'por cento','milhões','bilhões','estudo','pesquisa','dados','exemplo','passo','método',
];

/**
 * Function words excluded from keywords, hashtags and caption emphasis.
 *
 * This list is deliberately broad. A short list lets words like "there",
 * "every" and "most" win the "longest content word" tie-break, which produces
 * hashtags nobody would search and highlights the wrong word on screen.
 */
const STOP_WORDS = new Set([
  // English — determiners, pronouns, auxiliaries, conjunctions, prepositions
  'the','a','an','and','or','but','if','then','than','that','this','these','those','is','are',
  'was','were','be','been','being','am','to','of','in','on','at','for','with','as','by','from',
  'it','its','i','you','he','she','we','they','me','him','her','us','them','my','your','our',
  'their','his','hers','ours','theirs','mine','yours','myself','yourself','itself','themselves',
  'do','does','did','doing','done','have','has','had','having','will','would','can','could',
  'shall','should','may','might','must','not','no','nor','so','such','own','same',
  'up','down','out','off','over','under','about','into','onto','upon','through','during','before',
  'after','above','below','between','among','against','within','without','across','behind','beyond',
  'just','very','really','quite','rather','pretty','too','also','even','still','yet','already',
  'like','get','got','gets','getting','go','going','goes','went','gone','come','comes','came',
  'make','makes','made','making','take','takes','took','taken','put','puts','say','says','said',
  'know','knows','knew','known','think','thinks','thought','want','wants','wanted','need','needs',
  'see','sees','saw','seen','look','looks','looked','use','uses','used','way','ways','thing','things',
  'here','there','where','when','why','how','what','which','who','whom','whose','while','because',
  'all','any','both','each','few','more','most','other','others','some','none','every','everything',
  'anything','nothing','something','someone','anyone','everyone','nobody','one','ones','two',
  'now','then','today','tomorrow','yesterday','always','never','often','sometimes','usually',
  'again','once','ever','much','many','lot','lots','bit','kind','sort','well','good','bad',
  'yeah','yes','okay','ok','right','sure','actually','basically','literally','honestly',
  // Low-signal nouns: grammatical enough to survive a stop-word filter, but
  // useless as a hashtag or an on-screen highlighted keyword.
  'time','times','day','days','week','weeks','month','months','year','years','moment','moments',
  'people','person','guy','guys','man','woman','stuff','point','points','part','parts','place',
  'case','cases','fact','facts','idea','ideas','reason','reasons','end','start','back','side',
  'let','lets','going','gonna','wanna','really','maybe','probably','definitely',
  // Portuguese
  'o','a','os','as','de','da','do','das','dos','em','no','na','nos','nas','um','uma','uns','umas',
  'que','e','ou','mas','se','por','para','com','como','mais','menos','já','não','sim','ser','estar',
  'é','são','era','foi','sou','eu','você','vocês','ele','ela','eles','elas','nós','meu','minha',
  'seu','sua','nosso','nossa','isso','isto','aquilo','aquele','aquela','ao','à','pelo','pela',
  'muito','pouco','tudo','nada','algo','alguém','ninguém','sempre','nunca','agora','então','aqui',
  'ali','lá','onde','quando','porque','qual','quem','cada','todo','toda','todos','todas','outro',
  'outra','mesmo','mesma','também','ainda','só','apenas','bem','mal','coisa','coisas','fazer',
  'faz','fez','ter','tem','teve','ir','vai','foi','vou','pode','podem','deve','devem','tipo',
  // Spanish
  'el','la','los','las','del','al','y','o','pero','si','en','con','sin','por','para','como','más',
  'menos','muy','ya','no','sí','ser','estar','es','son','era','fue','yo','tú','él','ella','ellos',
  'nosotros','mi','tu','su','esto','eso','aquello','todo','nada','algo','alguien','nadie','siempre',
  'nunca','ahora','entonces','aquí','allí','donde','cuando','porque','cual','quien','cada','otro',
  'mismo','también','solo','bien','cosa','cosas','hacer','hace','tener','tiene','ir','va',
]);

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(text: string): string[] {
  return normalize(text)
    .replace(/[^a-z0-9' ]/g, ' ')
    .split(' ')
    .filter(Boolean);
}

export function contentWords(text: string): string[] {
  return tokenize(text).filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

/** Count how many phrases from `markers` appear in `text`. */
export function countMarkers(text: string, markers: string[]): number {
  const n = normalize(text);
  let count = 0;
  for (const m of markers) {
    const nm = normalize(m);
    if (!nm) continue;
    let idx = n.indexOf(nm);
    while (idx !== -1) {
      count++;
      idx = n.indexOf(nm, idx + nm.length);
    }
  }
  return count;
}

export function sentenceSplit(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Fraction of tokens that are filler words. */
export function fillerRatio(text: string): number {
  const tokens = tokenize(text);
  if (!tokens.length) return 0;
  let hits = 0;
  for (const t of tokens) if (FILLER_WORDS.has(t)) hits++;
  // Multi-word fillers ("you know") are counted on the raw string.
  const n = normalize(text);
  for (const f of FILLER_WORDS) {
    if (f.includes(' ') && n.includes(f)) hits += 1;
  }
  return Math.min(1, hits / tokens.length);
}

/** Type-token ratio — a proxy for vocabulary richness. */
export function lexicalDiversity(text: string): number {
  const tokens = tokenize(text);
  if (tokens.length < 5) return 0;
  return new Set(tokens).size / tokens.length;
}

/** Cosine similarity over bag-of-content-words. */
export function textSimilarity(a: string, b: string): number {
  const wa = contentWords(a);
  const wb = contentWords(b);
  if (!wa.length || !wb.length) return 0;

  const fa = new Map<string, number>();
  const fb = new Map<string, number>();
  for (const w of wa) fa.set(w, (fa.get(w) ?? 0) + 1);
  for (const w of wb) fb.set(w, (fb.get(w) ?? 0) + 1);

  let dot = 0;
  for (const [w, c] of fa) dot += c * (fb.get(w) ?? 0);
  if (dot === 0) return 0;

  let na = 0;
  let nb = 0;
  for (const c of fa.values()) na += c * c;
  for (const c of fb.values()) nb += c * c;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/**
 * Top keywords by term frequency, ignoring stop words.
 * `documentFreq` optionally down-weights words common across the whole video.
 */
export function extractKeywords(
  text: string,
  limit = 8,
  documentFreq?: Map<string, number>,
  totalDocs = 1,
): string[] {
  const words = contentWords(text);
  if (!words.length) return [];
  const tf = new Map<string, number>();
  for (const w of words) tf.set(w, (tf.get(w) ?? 0) + 1);

  const scored = [...tf.entries()].map(([w, c]) => {
    const df = documentFreq?.get(w) ?? 1;
    const idf = Math.log((totalDocs + 1) / (df + 1)) + 1;
    return [w, (c / words.length) * idf] as const;
  });

  scored.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return scored.slice(0, limit).map(([w]) => w);
}

/** Does the text look like it starts mid-thought? */
export function startsAbruptly(text: string): boolean {
  const first = tokenize(text)[0];
  if (!first) return true;
  if (DANGLING_OPENERS.includes(first)) return true;
  // A lowercase pronoun-less continuation like "...and that is why" also reads badly.
  const raw = text.trim();
  return /^\p{Ll}/u.test(raw) && !/^(eu|você|ele|ela|a|o|não|quando|quem|qual|i|i'm|i've|you|we|they|he|she|it|this|that|there|here|so)(?![\p{L}'])/iu.test(raw);
}

/**
 * Is this line the rest of the sentence before it? Transcripts break long
 * sentences in two, and the second half ("bacanas.", "de juros.") says
 * nothing to someone who has not heard the first.
 */
export function continuesSentence(before: string | undefined, line: string): boolean {
  return Boolean(before?.trim()) && !/[.!?…]["'”’)\]]*$/.test(before!.trim()) && /^\p{Ll}/u.test(line.trim());
}

const GREETING =
  /^(?:(?:fala|e a[ií]|oi|ol[aá]|salve|bom dia|boa tarde|boa noite|hey|hi|hello|what'?s up)[\s,!]+(?:galera|pessoal|gente|rapaziada|meus|minha|turma|amigos|todos|guys|everyone|folks|e a[ií])|sejam? (?:muito |todos )*bem[- ]?vind|(?:como (?:é )?que|como) (?:voc[eê]s?|c[eê]s?|cê) (?:est[aáã]|t[aáã])|tudo (?:bem|bom|certo)(?: com| por| a[ií]|\?|,|$)|(?:estamos|t[aá]) come[cç]ando|come[cç]ando (?:mais|agora)|welcome (?:back )?to)/i;
const HOUSEKEEPING =
  /(?:se inscrev|inscreva-se|deix[ae] (?:o |seu |aquele )?like|ativa (?:o )?sininho|compartilha (?:o|esse|com)|link (?:na|t[aá] na|da) (?:bio|descri)|pr[oó]xima pergunta|vamos pr[ao]a? (?:pr[oó]xim|pergunta|n[ií]vel)|vamos para (?:a|o) pr[oó]xim|muito obrigad[oa] (?:por|pela|a todos|gente)|considera[cç][oõ]es finais|at[eé] a pr[oó]xima|valeu,? (?:galera|pessoal|gente)|tchau|subscribe|next question|thanks for watching)/i;

/**
 * Show talk, not the moment: a greeting, the next question being called, a
 * goodbye, a request to subscribe. Short lines only: a long one that happens
 * to say "tchau" carries something else too.
 */
export function isShowTalk(line: string): boolean {
  const text = line.trim();
  return text.split(/\s+/).length <= 14 && (GREETING.test(text) || HOUSEKEEPING.test(text));
}

/** Does the text look like it stops mid-thought? */
export function endsAbruptly(text: string): boolean {
  const raw = text.trim();
  if (!raw) return true;
  if (/[.!?…"'\)]$/.test(raw)) return false;
  return true;
}

/** Words per second — a proxy for delivery energy. */
export function speechRate(text: string, durationSec: number): number {
  if (durationSec <= 0) return 0;
  return tokenize(text).length / durationSec;
}

/** Phrases that mark a line someone would quote. */
export const QUOTE_MARKERS = [
  'the secret', 'the truth', 'the problem is', 'the real', 'the only', 'the biggest', 'the best', 'the worst',
  'nobody tells you', 'the key', 'the reason', 'the difference', 'stop', 'if you', 'never', 'always',
  'o segredo', 'a verdade', 'o problema é', 'o único', 'a chave', 'o maior', 'o melhor', 'o pior', 'ninguém te conta',
  'a diferença', 'pare de', 'se você', 'nunca', 'sempre', 'el secreto', 'la verdad', 'el problema es',
];

/** Phrases that mark a strong, contestable opinion. */
export const HOT_TAKE_MARKERS = [
  'unpopular opinion', 'hot take', 'i disagree', 'overrated', 'underrated', 'controversial', 'i don\'t care',
  'is a lie', 'is a myth', 'is a scam', 'is dead', 'is wrong', 'you\'re wrong', 'nobody talks about', 'stop doing',
  'the problem with', 'i hate', 'worst', 'trash', 'honestly', 'let\'s be honest', 'change my mind',
  'opinião impopular', 'polêmic', 'discordo', 'superestimad', 'subestimad', 'é mentira', 'é um mito', 'é golpe',
  'tá errado', 'está errado', 'ninguém fala', 'eu odeio', 'sendo sincero', 'vou ser sincero',
  'opinión impopular', 'no estoy de acuerdo', 'sobrevalorad',
];
