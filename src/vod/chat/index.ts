/**
 * Chat replay for a VOD, from whichever platform it is on, plus storage of
 * what was read: the raw messages go to object storage gzipped (they can be
 * hundreds of thousands of lines), and only counts ever reach the database.
 */
import { gzipSync, gunzipSync } from 'node:zlib';
import { getStorage } from '@/storage';
import type { ChatFetchResult, ChatMessage, VodInfo } from '../types';
import { fetchTwitchChat } from './twitch';
import { fetchKickChat } from './kick';

export async function fetchVodChat(
  info: VodInfo,
  options: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {},
): Promise<ChatFetchResult> {
  if (info.platform === 'twitch') {
    return fetchTwitchChat(info.id, { durationSec: info.durationSec, ...options });
  }
  if (!info.channelId || !info.startedAt) {
    throw new Error('Kick did not say which channel or when the stream started, so its chat cannot be found.');
  }
  return fetchKickChat({ channelId: info.channelId, startedAt: info.startedAt, durationSec: info.durationSec, ...options });
}

/** Compact on disk: [t, user, text, emotes?] per message. */
export async function saveChat(key: string, messages: ChatMessage[]): Promise<number> {
  const rows = messages.map((m) => (m.emotes?.length ? [m.t, m.user, m.text, m.emotes] : [m.t, m.user, m.text]));
  const body = gzipSync(Buffer.from(JSON.stringify(rows)));
  await getStorage().putBuffer(key, body, 'application/gzip');
  return body.length;
}

export async function loadChat(key: string): Promise<ChatMessage[]> {
  const body = await getStorage().getBuffer(key);
  const rows = JSON.parse(gunzipSync(body).toString('utf8')) as Array<[number, string, string, string[]?]>;
  return rows.map(([t, user, text, emotes]) => ({ t, user, text, ...(emotes ? { emotes } : {}) }));
}
