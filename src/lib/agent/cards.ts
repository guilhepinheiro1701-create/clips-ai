/**
 * What Lumi can put in a conversation besides words. The server builds every
 * card; the website (components/lumi) and the phone app (ui/LumiCards.kt)
 * draw them. Values arrive already written in Portuguese, except in charts.
 */
export type Unit = 'whole' | 'pct' | 'brl' | 'sec' | 'times';

export interface ListItem { title: string; detail?: string; value?: string; href?: string; platform?: string }

export type Card =
  | { type: 'figures'; title?: string; items: Array<{ label: string; value: string; note?: string }> }
  | { type: 'line'; title: string; unit: Unit; points: Array<{ date: string; value: number }> }
  | { type: 'bars'; title: string; unit: Unit; items: Array<{ name: string; value: number; note?: string }> }
  | { type: 'table'; title: string; columns: string[]; rows: string[][] }
  | { type: 'list'; title: string; items: ListItem[] }
  | { type: 'progress'; title: string; items: Array<{ label: string; value: number; note?: string }> }
  | { type: 'plan'; title: string; items: Array<{ text: string; when?: string; done: boolean }> }
  /** An action that waits for the owner's tap. `tool` and `args` stay on the server's copy. */
  | { type: 'confirm'; title: string; lines: Array<{ label: string; value: string }>; status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'; result?: string; href?: string; tool: string; args: Record<string, unknown> }
  /** A request for Claude: a draft until the owner sends it. */
  | { type: 'claude'; title: string; body: string; status: 'draft' | 'waiting' | 'working' | 'done' | 'cancelled'; requestId?: string; reply?: string; url?: string };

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
  createdAt: string;
}

export const UNIT: Record<Unit, (n: number) => string> = {
  whole: (n) => Math.round(n).toLocaleString('pt-BR'),
  pct: (n) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`,
  brl: (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }),
  sec: (n) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`,
  times: (n) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}x`,
};
