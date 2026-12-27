/**
 * The two questions that throw out weak clips before anything else is asked.
 *
 * They came from a clipper with millions of views in the owner's own
 * championship (2026-12-27): "would my mother watch this?" and "would someone
 * who does not know him watch at least half?". An editor who has just heard
 * two hours of a podcast knows everyone in it and stops noticing how much a
 * clip leans on that; a stranger scrolling past does not know anyone.
 *
 * What the numbers say: docs/AGENT_HANDOFF.md, entry 56.
 */

/** For every prompt that chooses, judges or orders short clips. Short: a small local model reads it each time. */
export const STRANGER_TEST = `TWO QUESTIONS COME FIRST. Forget that you know these people and answer honestly, 0-10:
- anyone: would my mother, who follows none of this and has no interest in the show, stop and watch it? High for what every home knows (money, family, food, work, faith, health, fear, a crime, a huge laugh, a strange fact). Low for a list of players, prices in a game, an inside joke, a channel talking about itself.
- halfway: would someone who has never heard of the person speaking stay for at least half? High when the opening alone raises a question about the subject. Low when the only reason to stay is liking the person.
A name helps only if that mother would know it (Neymar, Lula). The host, the guest or the streamer is a stranger to her: the subject has to hold the clip by itself. Under 4 is a no. Two noes: it is not a clip, however good the rest looks.`;

/** For the prompts that write titles. */
export const STRANGER_TITLE = `Write for someone who knows nobody in the video: the title names the SUBJECT that person cares about (what a repair cost, why a feast falls on that day), and a name only when everybody in the country knows it. For anyone else use who they are ("o padre", "a delegada", "o eletricista").`;

/** 0-10 answers; null when the model gave none. */
export interface StrangerMarks {
  anyone: number | null;
  halfway: number | null;
}

const PASS = 4;

const mark = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(10, v > 10 ? v / 10 : v)) : null;

export const readStranger = (row: Record<string, unknown>): StrangerMarks => ({ anyone: mark(row.anyone), halfway: mark(row.halfway) });

/** How many of the two questions the clip fails. A question left without an answer is not a no. */
export const strangerFails = (m: StrangerMarks | null | undefined): number =>
  m ? [m.anyone, m.halfway].filter((v) => v !== null && v < PASS).length : 0;

/** What is left of a 0-99 score after the two questions. */
export const strangerFactor = (m: StrangerMarks | null | undefined): number => [1, 0.88, 0.65][strangerFails(m)]!;

/** The most a 0-1 verdict may be: with one no it is for fans only (under 65), with two it is not a clip (under 45). */
export const strangerCap = (m: StrangerMarks | null | undefined): number => [1, 0.64, 0.44][strangerFails(m)]!;

export const STRANGER_PROPS = { anyone: { type: 'number' }, halfway: { type: 'number' } } as const;
