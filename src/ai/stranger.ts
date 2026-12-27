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

/**
 * The second piece of advice, from another clipper the same day: can the
 * video be understood in its first five seconds, and do they make one want
 * the rest? Our own retention curves drop hardest between second 4 and 6.
 * A no here is not the end of a clip: it opens on another line.
 */
export const OPENING_TEST = `THEN THE FIRST 5 SECONDS. Most people leave between second 4 and 6. Read only the first 12 to 15 words of the clip, as if nothing else existed, and answer 0-10:
- clear: is it understood what this is about? High: "O eletricista cobrou 150 reais só pra olhar". Low: "então, aí ele foi lá", a greeting, someone getting ready, the end of an earlier sentence.
- hook: do those words make one want the next sentence?
If either is under 4, the clip opens in the wrong place: start it on a later line that names the subject or gives the surprise, and score that opening. If no line does, mark it low.`;

/** For the prompts that write titles. */
export const STRANGER_TITLE = `Write for someone who knows nobody in the video: the title names the SUBJECT that person cares about (what a repair cost, why a feast falls on that day), and a name only when everybody in the country knows it. For anyone else use who they are ("o padre", "a delegada", "o eletricista").`;

/** 0-10 answers; null when the model gave none. */
export interface StrangerMarks {
  anyone: number | null;
  halfway: number | null;
  /** Are the first five seconds understood on their own? */
  clear: number | null;
}

const PASS = 4;

const mark = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(10, v > 10 ? v / 10 : v)) : null;

export const readStranger = (row: Record<string, unknown>): StrangerMarks => ({ anyone: mark(row.anyone), halfway: mark(row.halfway), clear: mark(row.clear) });

/** Nobody can tell from the first five seconds what the clip is about. */
export const muddyOpening = (m: StrangerMarks | null | undefined): boolean => m?.clear != null && m.clear < PASS;

/** What a 0-1 hook is worth once the opening is checked: words nobody understands hook nobody. */
export const openingHook = (hook: number, m: StrangerMarks | null | undefined): number => (muddyOpening(m) ? Math.min(hook, 0.35) : hook);

/** How many of the two questions the clip fails. A question left without an answer is not a no. */
export const strangerFails = (m: StrangerMarks | null | undefined): number =>
  m ? [m.anyone, m.halfway].filter((v) => v !== null && v < PASS).length : 0;

/** What is left of a 0-99 score after the two questions. */
export const strangerFactor = (m: StrangerMarks | null | undefined): number => [1, 0.88, 0.65][strangerFails(m)]! * (muddyOpening(m) ? 0.92 : 1);

/** The most a 0-1 verdict may be: with one no it is for fans only (under 65), with two it is not a clip (under 45); an unclear opening is never "works with no context" (85). */
export const strangerCap = (m: StrangerMarks | null | undefined): number => Math.min([1, 0.64, 0.44][strangerFails(m)]!, muddyOpening(m) ? 0.84 : 1);

export const STRANGER_PROPS = { anyone: { type: 'number' }, halfway: { type: 'number' }, clear: { type: 'number' } } as const;
