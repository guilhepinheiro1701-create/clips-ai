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
 * The beds the owner wants under every clip: quiet tension with a steady
 * pulse. Chosen by measuring the suspense tracks: they start in the first
 * second, hold their level through a Short, and keep enough above the bass to
 * be heard on a phone. Names as in the catalogue.
 */
export const TENSION_BEDS = ['I Can Feel it Coming', 'Gloom Horizon', 'Static Motion', 'Constance', 'Half Mystery', 'Rising Tide', 'Crypto', 'Unanswered Questions'];

/** A tension bed for a clip; any suspense track while the library lacks them. */
export function pickTension<T extends PickableTrack & { name: string }>(tracks: T[], seed: string, recent: string[] = []): T | null {
  const beds = tracks.filter((t) => TENSION_BEDS.includes(t.name.split(' · ')[0]!)).map((t) => ({ ...t, moods: ['suspense'] }));
  return pickTrack(beds.length ? beds : tracks, 'suspense', seed, recent);
}

/**
 * How the automatic bed sits. The library's tracks are all brought to -16
 * LUFS, so this lands about 16 dB under a voice at -14 while someone speaks:
 * heard, never fighting the words.
 */
export const AUTO_MUSIC: Omit<MusicSettings, 'trackId'> = { volume: 0.3, duck: true, duckLevel: 0.65, offsetSec: 0 };

/** The caption with the credit a licence asks for, once. */
export function withCredit(caption: string, credit: string | null | undefined): string {
  if (!credit || caption.includes(credit)) return caption;
  return caption.trim() ? `${caption.trim()}\n\n${credit}` : credit;
}

/** The caption without the credit an earlier track left there. */
export function withoutCredit(caption: string): string {
  return caption.replace(/\n*^Música: ".*creativecommons\.org\/\S+$/gm, '').trim();
}
