/**
 * What chat is reacting *with*.
 *
 * Message volume says something happened; what people type says what. A
 * wall of KEKW is a funny moment, PogChamp is a play, "CLIP IT" is chat doing
 * the clipping for us. Emotes from 7TV/BTTV/FFZ arrive as plain words, so
 * everything is matched as text.
 *
 * The lists cover English Twitch slang plus Portuguese and Spanish chat,
 * which have their own laughter ("KKKKKK", "jajaja") and their own words for
 * "clip it" ("CLIPA", "clipalo").
 */
import type { ReactionKind } from './types';

const WORDS: Record<ReactionKind, string[]> = {
  laugh: [
    'lul', 'lulw', 'omegalul', 'kekw', 'kek', 'kekl', 'icant', 'lmao', 'lmfao', 'lol', 'rofl', 'xd',
    'pepelaugh', 'elegiggle', '4head', 'lulw', 'kekwait', 'omegakek', 'dead', 'im dead', 'aham',
    'rsrs', 'kkk', 'jaja', 'jsjs', 'haha', 'hehe', 'huehue', 'pffft', 'lmaoo', 'skull',
  ],
  hype: [
    'pog', 'pogchamp', 'poggers', 'pogu', 'poggies', 'pogge', 'pogo', 'w', 'ww', 'lets go', 'letsgo', 'lfg',
    'gg', 'ggs', 'ez', 'hype', 'goat', 'insane', 'clutch', 'ace', 'sheesh', 'cinema', 'peak', 'banger',
    'insano', 'brabo', 'monstro', 'absurdo', 'vamo', 'vamos', 'bora', 'golazo', 'golaço', 'goool', 'crack', 'god',
  ],
  shock: [
    'wtf', 'what', 'omg', 'monkas', 'monkaw', 'monkaomega', 'd:', 'no way', 'noway', 'nanii', 'nani', 'holy',
    'aware', 'mds', 'meu deus', 'caralho', 'nossa', 'oq', 'que isso', 'qq', 'no mames', 'que', 'wait', 'bruhh',
    'jesus', 'yooo', 'yoo', 'ayo', 'ayoo',
  ],
  fail: [
    'f', 'l', 'll', 'rip', 'sadge', 'biblethump', 'notlikethis', 'unlucky', 'throw', 'throwing', 'pepehands',
    'sadgecry', 'widepeepohappy', 'diff', 'noob', 'trash', 'perdeu', 'triste', 'f no chat', 'que pena', 'ruim',
  ],
  cringe: ['cringe', 'bruh', 'yikes', 'awkward', 'monkagiga', 'vergonha', 'constrangedor', 'mico', 'weirdchamp', 'oof'],
  clip: [
    'clip', 'clip it', 'clipit', 'clipped', 'clipping', 'clip that', 'clipa', 'clipar', 'clipou', 'clipe', 'clipem',
    'clipalo', 'clipeen', 'clipeado', 'clipiado',
  ],
  // The moments chat goes soft over: a sweet story, a pet, a kind donation.
  wholesome: [
    '<3', 'aww', 'awww', 'wholesome', 'cute', 'adorable', 'peepohappy', 'widepeepohappy', 'love', 'heart', 'bless',
    'fofo', 'fofa', 'que lindo', 'que fofo', 'lindo', 'linda', 'te amo', 'que tierno', 'tierno', 'hermoso',
  ],
  // The streamer losing it — and chat egging them on.
  rage: [
    'malding', 'mald', 'tilted', 'tilt', 'rage', 'ragequit', 'rage quit', 'calm down', 'chill', 'copium', 'madge',
    'pepeangry', 'stressed', 'calma', 'surtou', 'surtando', 'pistola', 'nervoso', 'puto', 'tiltou', 'enojado', 'se enojó',
  ],
  question: ['?', 'what happened', 'wym', 'huh', 'oque', 'o que', 'que paso', 'que pasó', 'entendi nada', 'confused'],
};

const EMOJI: Partial<Record<ReactionKind, RegExp>> = {
  laugh: /[😂🤣💀😭]/u,
  hype: /[🔥🐐🎉💯🙌]/u,
  shock: /[😱😳🤯😮🫢]/u,
  fail: /[😢😞🥲]/u,
  cringe: /[😬🤦]/u,
  wholesome: /[❤🥰🥹💕💖😍]/u,
  rage: /[😡🤬😤]/u,
};

/** Repeated letters squashed, so "LOOOOL" and "KEKWWW" match their words. */
function squash(word: string): string {
  return word.replace(/(.)\1{2,}/g, '$1$1');
}

const SINGLE = new Map<string, ReactionKind[]>();
const PHRASES: Array<[string, ReactionKind]> = [];
for (const [kind, words] of Object.entries(WORDS) as Array<[ReactionKind, string[]]>) {
  for (const w of words) {
    if (w.includes(' ')) PHRASES.push([w, kind]);
    else SINGLE.set(squash(w), [...(SINGLE.get(squash(w)) ?? []), kind]);
  }
}

/**
 * Words that are a reaction when they are the message ("WHAT", "F", "W") and
 * ordinary vocabulary inside a sentence ("what time is it").
 */
const SHORT_ONLY = new Set(
  ['what', 'que', 'wait', 'f', 'l', 'w', 'god', 'peak', 'dead', 'ruim', 'triste', 'oq', 'qq', 'huh', 'holy',
   'diff', 'throw', 'throwing', 'nossa', 'crack', 'ace', 'clip', 'clipe', 'trash', 'noob', 'jesus', 'cinema', 'skull',
   'love', 'heart', 'lindo', 'linda', 'cute', 'chill', 'tilt', 'rage', 'puto', 'nervoso', 'calma']
    .map(squash),
);

/** Patterns a word list cannot express. */
const PATTERNS: Array<[RegExp, ReactionKind]> = [
  [/^k{3,}$/i, 'laugh'], // KKKKKK — Brazilian laughter
  [/^(?:ha){2,}h?$/i, 'laugh'],
  [/^(?:ja){2,}j?$/i, 'laugh'],
  [/^(?:js){2,}j?$/i, 'laugh'],
  [/^(?:rs){2,}$/i, 'laugh'],
  [/^(?:he){2,}h?$/i, 'laugh'],
  [/^lo+l$/i, 'laugh'],
  [/^lmf?a+o+$/i, 'laugh'],
  [/^w{2,}$/i, 'hype'],
  [/^l{2,}$/i, 'fail'],
  [/^go{3,}l+$/i, 'hype'],
  [/^\?{2,}$/, 'question'],
  [/^!{3,}$/, 'shock'],
];

/** The reaction kinds one chat message carries. */
export function classifyMessage(text: string): Set<ReactionKind> {
  const kinds = new Set<ReactionKind>();
  const lower = text.toLowerCase();

  for (const [phrase, kind] of PHRASES) if (lower.includes(phrase)) kinds.add(kind);
  for (const [kind, re] of Object.entries(EMOJI) as Array<[ReactionKind, RegExp]>) if (re.test(text)) kinds.add(kind);

  const words = lower.split(/\s+/).filter(Boolean);
  for (const raw of words) {
    // Keep "?" and "d:" intact; trim other punctuation off the ends.
    const word = raw === '?' || raw === 'd:' ? raw : raw.replace(/^[^\p{L}\p{N}?]+|[^\p{L}\p{N}?:]+$/gu, '');
    if (!word) continue;
    if (words.length > 3 && SHORT_ONLY.has(squash(word))) continue;
    for (const kind of SINGLE.get(squash(word)) ?? []) kinds.add(kind);
    for (const [re, kind] of PATTERNS) if (re.test(word)) kinds.add(kind);
  }

  // A message that is nothing but question marks is confusion, not a question.
  if (/^\s*\?+\s*$/.test(text)) kinds.add('question');
  return kinds;
}

/**
 * A message's gist, for spotting a chat that is all typing the same thing.
 * The first two words, squashed and lowercased: "KEKW KEKW KEKW" and "kekww"
 * are the same reaction.
 */
export function messageGist(text: string): string {
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => squash(w.replace(/[^\p{L}\p{N}?]/gu, '')).replace(/(.)\1+/g, '$1'))
    .filter(Boolean)
    .join(' ');
}

/** How much each kind counts towards "this is a moment worth clipping". */
export const REACTION_WEIGHTS: Record<ReactionKind, number> = {
  laugh: 1,
  hype: 1,
  shock: 0.9,
  clip: 1.6,
  fail: 0.7,
  cringe: 0.6,
  wholesome: 0.7,
  rage: 0.85,
  question: 0.25,
};

/** Chat bots whose messages are announcements, not reactions. */
export const CHAT_BOTS = new Set([
  'nightbot', 'streamelements', 'streamlabs', 'moobot', 'fossabot', 'wizebot', 'sery_bot', 'soundalerts',
  'botrixoficial', 'kicklet', 'kickbot', 'blerp', 'pokemoncommunitygame', 'streamstickers', 'commanderroot',
]);

/** Chat without the bots: their announcements are not the crowd reacting. */
export function withoutBots<T extends { user: string }>(messages: T[]): T[] {
  return messages.filter((m) => !CHAT_BOTS.has(m.user.toLowerCase()));
}

/**
 * Chat that is about the channel, not the content: bits and cheers, sub and
 * gift thank-yous, raid trains, giveaway entries, bot commands. These spike
 * hard and mean nothing about what happened on stream — a donation alert gets
 * fifty "W"s whatever was on screen — so they are counted apart and push the
 * score of a moment down rather than up.
 */
const NOISE_PATTERNS: RegExp[] = [
  /^!/, // !enter, !drop, !points — commands
  /\bcheer\d+\b/i, // Twitch bits
  /\b(?:\w+)?raid(?:ers?|ing)?\b/i,
  /\b(?:gift(?:ed)?|subbed|subscribed|resub|prime sub|hype ?train|bits)\b/i,
  /\b(?:thanks?|ty|valeu|obrigad[oa]|gracias)\s+(?:(?:for|pelo|pela|pelos|por)\s+)?(?:the\s+|o\s+|a\s+|el\s+|la\s+)?(?:sub|gift|bits|follow|raid|dono|donation|doa[cç][aã]o|donaci[oó]n)/i,
  /\b(?:giveaway|sorteio|sorteo)\b/i,
  /^\s*@\w+\s*$/, // just a mention
];

export function isNoiseMessage(text: string): boolean {
  return NOISE_PATTERNS.some((re) => re.test(text));
}

/**
 * Shouting in text: mostly capitals, or a run of exclamation marks. Typed
 * excitement survives where emotes do not — someone writing "WHAT WAS THAT"
 * is reacting as hard as a KEKW.
 */
export function isExcitedMessage(text: string): boolean {
  if (/!{2,}/.test(text)) return true;
  const letters = text.replace(/[^\p{L}]/gu, '');
  if (letters.length < 4) return false;
  const upper = letters.replace(/[^\p{Lu}]/gu, '').length;
  return upper / letters.length >= 0.75;
}
