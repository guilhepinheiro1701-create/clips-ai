/**
 * Phone notifications through ntfy (https://ntfy.sh): the owner installs the
 * ntfy app, subscribes to a topic, and pastes the topic URL in Settings.
 * Nothing is sent until they do. Works with ntfy.sh or a self-hosted server.
 *
 * Messages go as JSON to the server root, so titles may hold any character
 * (ntfy's header-based publishing only takes ASCII).
 */
import 'server-only';
import { prisma } from '@/lib/db';

export interface PushMessage {
  title: string;
  body?: string;
  /** Opened when the notification is tapped. */
  click?: string | null;
  /** ntfy tags: emoji shortcodes such as "tada" show as icons. */
  tags?: string[];
  /** 1 (min) to 5 (max); 3 is ntfy's default. */
  priority?: 1 | 2 | 3 | 4 | 5;
}

/** "https://ntfy.sh/my-topic" split into the server and the topic, or null when it is not one. */
export function parsePushUrl(raw: string): { server: string; topic: string } | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || u.search || u.hash) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  if (parts.length !== 1 || !/^[\w-]{1,64}$/.test(parts[0])) return null;
  return { server: u.origin, topic: parts[0] };
}

/** Send one message to a topic URL. Throws when the server refuses it. */
export async function sendTo(url: string, msg: PushMessage): Promise<void> {
  const target = parsePushUrl(url);
  if (!target) throw new Error('Not an ntfy topic URL.');
  const res = await fetch(`${target.server}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      topic: target.topic,
      title: msg.title.slice(0, 250),
      message: (msg.body ?? '').slice(0, 3500) || msg.title.slice(0, 250),
      ...(msg.click ? { click: msg.click } : {}),
      ...(msg.tags?.length ? { tags: msg.tags } : {}),
      ...(msg.priority ? { priority: msg.priority } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`ntfy answered ${res.status}.`);
}

/** Send to the owner's phone if they set it up. Never throws. */
export async function push(userId: string, msg: PushMessage): Promise<void> {
  try {
    const s = await prisma.userSettings.findUnique({ where: { userId }, select: { pushUrl: true } });
    if (s?.pushUrl) await sendTo(s.pushUrl, msg);
  } catch (err) {
    console.warn('[push] not sent:', (err as Error).message);
  }
}
