/**
 * What Lumi can put in a conversation besides words. The server builds every
 * card; the website (components/lumi) and the phone app (ui/LumiCards.kt)
 * draw them. Values arrive already written in Portuguese, except in charts.
 */
export type Unit = 'whole' | 'pct' | 'brl' | 'sec' | 'times';

/** `image` is a storage key of ClipForge or a full https address. `clip` lets the server find the picture. */
export interface ListItem { title: string; detail?: string; value?: string; href?: string; platform?: string; image?: string; clip?: string }

/** `at`: after how many characters of the message's text the card goes. Older messages have none, and show their cards first. */
export type Card = { at?: number } & (
  | { type: 'figures'; title?: string; items: Array<{ label: string; value: string; note?: string }> }
  | { type: 'line'; title: string; unit: Unit; points: Array<{ date: string; value: number }> }
  | { type: 'bars'; title: string; unit: Unit; items: Array<{ name: string; value: number; note?: string }> }
  | { type: 'table'; title: string; columns: string[]; rows: string[][] }
  | { type: 'list'; title: string; items: ListItem[] }
  | { type: 'progress'; title: string; items: Array<{ label: string; value: number; note?: string }> }
  | { type: 'plan'; title: string; items: Array<{ text: string; when?: string; done: boolean }> }
  /** Videos by their covers. */
  | { type: 'gallery'; title: string; items: ListItem[] }
  /** People in order, with faces: a ranking. */
  | { type: 'people'; title: string; items: Array<{ name: string; place?: number; value: string; note?: string; image?: string; mine?: boolean }> }
  /** Parts of a whole. */
  | { type: 'share'; title: string; unit: Unit; items: Array<{ name: string; value: number }> }
  /** Two sides, line by line; `better` is the side that wins it. */
  | { type: 'versus'; title: string; sides: [string, string]; items: Array<{ label: string; a: string; b: string; better?: 'a' | 'b' }> }
  /** Weekday by time of day; null where nothing was measured. */
  | { type: 'heat'; title: string; columns: string[]; items: Array<{ name: string; values: Array<number | null> }>; note?: string }
  /** What goes out on each day. */
  | { type: 'calendar'; title: string; items: Array<{ date: string; posts: Array<{ time: string; title: string; platform?: string }> }> }
  /** Hooks, titles or captions ready to copy. */
  | { type: 'texts'; title: string; items: Array<{ text: string; note?: string }> }
  /** One number per name, standing: few names, short. */
  | { type: 'columns'; title: string; unit: Unit; items: Array<{ name: string; value: number }> }
  /** Two to four lines over the same days or names. */
  | { type: 'lines'; title: string; unit: Unit; columns: string[]; items: Array<{ name: string; values: Array<number | null> }> }
  /** From many to few: reached, watched, followed. */
  | { type: 'funnel'; title: string; unit: Unit; items: Array<{ name: string; value: number }> }
  /** How far one number is on its scale. */
  | { type: 'gauge'; title: string; unit: Unit; items: Array<{ name: string; value: number; max: number; note?: string }> }
  | { type: 'change'; title: string; unit: Unit; items: Array<{ name: string; before: number; now: number }> }
  | { type: 'timeline'; title: string; items: Array<{ when: string; text: string; note?: string }> }
  | { type: 'steps'; title: string; items: Array<{ text: string; note?: string }> }
  /** A video second by second: what is said and what is seen. */
  | { type: 'script'; title: string; items: Array<{ when: string; text: string; note?: string }> }
  /** A post as it will look, ready to copy. */
  | { type: 'post'; title: string; platform?: string; text: string; body: string; tags: string[] }
  /** Ways to go on: a tap sends the choice as the owner's message. */
  | { type: 'choices'; title: string; items: Array<{ text: string; note?: string }> }
  /** Ideas by what they bring and what they cost, 1 to 5 each. */
  | { type: 'matrix'; title: string; items: Array<{ name: string; gain: number; effort: number }> }
  | { type: 'verdict'; title: string; good: string[]; bad: string[]; say?: string }
  /** What Lumi learned from a correction; the owner can take it back. */
  | { type: 'lesson'; title: string; text: string; status: 'kept' | 'dropped'; memoryId: string }
  /** An action that waits for the owner's tap. `tool` and `args` stay on the server's copy. */
  | { type: 'confirm'; title: string; lines: Array<{ label: string; value: string }>; status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'; result?: string; href?: string; tool: string; args: Record<string, unknown> }
  /** A request for Claude: a draft until the owner sends it. */
  | { type: 'claude'; title: string; body: string; status: 'draft' | 'waiting' | 'working' | 'done' | 'cancelled'; requestId?: string; reply?: string; url?: string }
);

export interface Step { tool: string; label: string; status: 'running' | 'done' | 'failed' }

export type MessageStatus = 'running' | 'done' | 'failed' | 'stopped';

export interface AgentMessageDto {
  id: string;
  chatId: string;
  role: 'user' | 'assistant' | 'claude';
  text: string;
  steps: Step[];
  cards: Card[];
  status: MessageStatus;
  /** Said under the text: a number to check, a slower answer. */
  note: string | null;
  /** What it is doing right now, in words; null when only writing. */
  doing?: string | null;
  createdAt: string;
}

export const UNIT: Record<Unit, (n: number) => string> = {
  whole: (n) => Math.round(n).toLocaleString('pt-BR'),
  pct: (n) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`,
  brl: (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }),
  sec: (n) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`,
  times: (n) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}x`,
};
