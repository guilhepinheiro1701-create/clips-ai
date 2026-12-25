/**
 * Which music fits a moment. Shared by the pipeline, the editors and the MCP
 * tools, so "suspense" means the same everywhere. No server code in here.
 */
import type { MusicSettings } from './music';

export const MOODS = {
  beat: { label: 'Trap e rap', about: 'Trap, rap and lo-fi beats, the bed cut channels use. Fits almost any talk; it carries the other moods too.' },
  suspense: { label: 'Suspense', about: 'The classic tension bed of podcast cuts: a pulse or drone that asks "and then?". Stories, confessions, strong opinions.' },
  mystery: { label: 'Mistério', about: 'Crime, investigation, secrets, the unexplained.' },
  horror: { label: 'Terror', about: 'Ghosts, scares, morbid stories.' },
  sad: { label: 'Triste', about: 'Loss, illness, regret, a quiet confession.' },
  touching: { label: 'Emocionante', about: 'Kindness, faith, family, overcoming something.' },
  inspiring: { label: 'Inspirador', about: 'Advice, business, money, how someone made it.' },
  epic: { label: 'Épico', about: 'Great feats, sport, a turnaround.' },
  energy: { label: 'Energia', about: 'Fast and heavy: plays, training, rage, celebration.' },
  funny: { label: 'Engraçado', about: 'Jokes, fails, absurd stories.' },
  calm: { label: 'Calmo', about: 'Light conversation, lo-fi, curiosities.' },
} as const;
export type Mood = keyof typeof MOODS;
export const MOOD_KEYS = Object.keys(MOODS) as [Mood, ...Mood[]];
export const isMood = (v: unknown): v is Mood => typeof v === 'string' && Object.hasOwn(MOODS, v);

const BY_KIND: Record<string, Mood> = {
  funny: 'funny', fail: 'funny', reaction: 'funny', clutch: 'epic', rage: 'energy', hype: 'energy', shock: 'suspense',
  wholesome: 'touching', hot_take: 'suspense', story: 'suspense', insight: 'inspiring', debate: 'suspense',
};

/** Words that say what a moment is about better than its kind does. Stems, matched at the start of a word. */
const BY_WORDS: Partial<Record<Mood, string[]>> = {
  horror: ['fantasma', 'assombra', 'demônio', 'demonio', 'capeta', 'espírito', 'espirito', 'cemitério', 'cemiterio', 'exorcis', 'ghost', 'haunted'],
  mystery: ['assassin', 'crime', 'polícia', 'policia', 'delegad', 'investiga', 'preso', 'presa', 'prisão', 'cadeia', 'matou', 'sequestr', 'murder', 'police', 'prison'],
  sad: ['faleceu', 'morreu', 'velório', 'luto', 'câncer', 'cancer', 'chorei', 'chorando', 'saudade', 'depress', 'hospital', 'uti', 'died', 'funeral'],
  touching: ['deus', 'oração', 'milagre', 'emocion', 'gratidão', 'abraç', 'orgulho', 'padre', 'casamento', 'miracle'],
  inspiring: ['dinheiro', 'milhão', 'milhões', 'empresa', 'negócio', 'investi', 'faturamento', 'salário', 'sucesso', 'disciplina', 'money', 'business'],
  epic: ['campeão', 'campeões', 'título', 'final', 'gol', 'golaço', 'seleção', 'champion'],
  funny: ['kkk', 'risada', 'engraçad', 'piada', 'hahaha', 'zoeira', 'funny', 'joke'],
};

/** The mood of a clip, from what is said in it and the kind of moment it is. */
export function moodFor(kind: string | null | undefined, text: string): Mood {
  const words = text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  const points = new Map<Mood, number>();
  const usual = kind ? BY_KIND[kind] : undefined;
  if (usual) points.set(usual, 2);
  for (const [mood, stems] of Object.entries(BY_WORDS) as Array<[Mood, string[]]>) {
    // Each stem once: one name repeated ten times is still one subject.
    const hits = stems.filter((s) => words.some((w) => (s.length <= 3 ? w === s : w.startsWith(s)))).length;
    // A joke about a crime stays a joke, so a comic moment only yields to a subject that fills it.
    if (hits) points.set(mood, (points.get(mood) ?? 0) + Math.min(hits, 4) * (usual === 'funny' && mood !== 'funny' ? 0.6 : 1));
  }
  const [best] = [...points].sort((a, b) => b[1] - a[1]);
  // One stray word decides nothing: with no better sign, talk gets the bed most cuts use.
  return best && (best[1] >= 2 || usual) ? best[0] : 'suspense';
}

/** Where to look next when the library has nothing in a mood. */
const NEAR: Record<Mood, Mood[]> = {
  beat: ['energy', 'calm'],
  suspense: ['mystery', 'calm'], mystery: ['suspense', 'horror'], horror: ['mystery', 'suspense'], sad: ['touching', 'calm'], touching: ['inspiring', 'sad'],
  inspiring: ['touching', 'calm'], epic: ['energy', 'inspiring'], energy: ['epic'], funny: ['calm'], calm: ['inspiring'],
};

export interface PickableTrack { id: string; moods: string[] }

/**
 * A track in the mood, one the latest clips did not use when there is a
 * choice. Three times in four it is a beat when the mood has any: cut
 * channels play trap and rap, not film scores. The same clip always gets the
 * same track.
 */
export function pickTrack<T extends PickableTrack>(tracks: T[], mood: Mood, seed: string, recent: string[] = []): T | null {
  let hash = 0;
  for (const c of seed) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  for (const m of [mood, ...NEAR[mood]]) {
    const fits = tracks.filter((t) => t.moods.includes(m)).sort((a, b) => a.id.localeCompare(b.id));
    if (!fits.length) continue;
    const fresh = fits.filter((t) => !recent.includes(t.id));
    const from = fresh.length ? fresh : fits;
    const beats = from.filter((t) => t.moods.includes('beat'));
    const pool = beats.length && hash % 4 ? beats : from;
    return pool[Math.floor(hash / 4) % pool.length]!;
  }
  return null;
}

/**
 * How the automatic bed sits. The library's tracks are all brought to -16
 * LUFS, so this lands about 19 dB under a voice at -14 while someone speaks:
 * felt, never fighting the words.
 */
export const AUTO_MUSIC: Omit<MusicSettings, 'trackId'> = { volume: 0.2, duck: true, duckLevel: 0.65, offsetSec: 0 };

/** The caption with the credit a licence asks for, once. */
export function withCredit(caption: string, credit: string | null | undefined): string {
  if (!credit || caption.includes(credit)) return caption;
  return caption.trim() ? `${caption.trim()}\n\n${credit}` : credit;
}

/** The caption without the credit an earlier track left there. */
export function withoutCredit(caption: string): string {
  return caption.replace(/\n*^Música: ".*creativecommons\.org\/\S+$/gm, '').trim();
}
