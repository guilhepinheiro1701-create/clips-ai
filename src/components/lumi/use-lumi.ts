'use client';

/** One conversation with Lumi, kept up to date while it answers. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { AgentMessageDto } from '@/lib/agent/cards';
import { api, describeError } from '@/lib/client/api';

export interface LumiState { available: boolean; ready: boolean; model: string; why: string | null; chats: Array<{ id: string; title: string; updatedAt: string }>; suggestions: string[] }

export function useLumiState() {
  const [state, setState] = useState<LumiState | null>(null);
  const reload = useCallback(() => api.get<LumiState>('/api/agent').then(setState).catch(() => {}), []);
  useEffect(() => { void reload(); }, [reload]);
  return { state, reload };
}

export function useLumi(chatId: string | null, onChat: (id: string | null) => void) {
  const [messages, setMessages] = useState<AgentMessageDto[]>([]);
  const [loading, setLoading] = useState(Boolean(chatId));
  const [sending, setSending] = useState(false);
  const shown = useRef<string | null>(null);
  const reading = useRef<AbortController | null>(null);

  /** The newest state of a message. One that is over never goes back to being written. */
  const put = useCallback((m: AgentMessageDto) => setMessages((all) => all.map((x) => (x.id !== m.id || (x.status !== 'running' && m.status === 'running') ? x : m))), []);

  /** Read an answer while it is written. A dropped connection is picked up again: the answer lives on the server. */
  const follow = useCallback(async (id: string) => {
    reading.current?.abort();
    const mine = (reading.current = new AbortController());
    for (let tries = 0; tries < 30 && !mine.signal.aborted; tries++) {
      try {
        const res = await fetch(`/api/agent/messages/${id}/stream`, { signal: mine.signal });
        if (!res.ok || !res.body) throw new Error();
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let rest = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const lines = (rest + value).split('\n');
          rest = lines.pop() ?? '';
          const last = lines.filter(Boolean).at(-1);
          if (!last) continue;
          const m = JSON.parse(last) as AgentMessageDto;
          put(m);
          if (m.status !== 'running') return;
        }
      } catch {
        if (mine.signal.aborted) return;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  }, [put]);

  const load = useCallback(async (id: string) => {
    const c = await api.get<{ messages: AgentMessageDto[] }>(`/api/agent/chats/${id}`);
    if (shown.current !== id) return;
    // A question asked while this was on its way is newer than what came back.
    setMessages((all) => (all.length > c.messages.length ? all : c.messages));
    const open = c.messages.find((m) => m.status === 'running');
    if (open) void follow(open.id);
  }, [follow]);

  useEffect(() => {
    if (shown.current === chatId) return;
    shown.current = chatId;
    reading.current?.abort();
    setMessages([]);
    if (!chatId) { setLoading(false); return; }
    setLoading(true);
    load(chatId).catch(() => { if (shown.current === chatId) onChat(null); }).finally(() => setLoading(false));
  }, [chatId, load, onChat]);
  useEffect(() => () => reading.current?.abort(), []);

  const busy = sending || messages.some((m) => m.status === 'running');

  // Claude answers in its own time: look now and then while it owes one.
  const owed = !busy && messages.some((m) => m.cards.some((c) => c.type === 'claude' && (c.status === 'waiting' || c.status === 'working')));
  useEffect(() => {
    if (!owed || !chatId) return;
    const t = setInterval(() => { if (!document.hidden) void load(chatId).catch(() => {}); }, 20_000);
    return () => clearInterval(t);
  }, [owed, chatId, load]);

  const send = useCallback(async (text: string, o: { think?: boolean } = {}): Promise<boolean> => {
    setSending(true);
    const from = shown.current;
    try {
      const r = await api.post<{ chatId: string; user: AgentMessageDto; answer: AgentMessageDto }>('/api/agent/ask', { text, ...(from ? { chatId: from } : {}), ...o });
      // Another conversation was opened meanwhile: the answer waits in its own.
      if (shown.current !== from) return true;
      shown.current = r.chatId;
      setMessages((all) => [...all, r.user, r.answer]);
      onChat(r.chatId);
      void follow(r.answer.id);
      return true;
    } catch (err) {
      toast.error(describeError(err).message);
      return false;
    } finally {
      setSending(false);
    }
  }, [follow, onChat]);

  const stop = useCallback(() => { const m = messages.find((x) => x.status === 'running'); if (m) void api.post(`/api/agent/messages/${m.id}/stop`).catch(() => {}); }, [messages]);

  const tap = useCallback(async (message: AgentMessageDto, card: number, action: 'yes' | 'no' | 'check', item?: number) => {
    try {
      put((await api.post<{ message: AgentMessageDto }>(`/api/agent/messages/${message.id}/cards`, { card, action, ...(item === undefined ? {} : { item }) })).message);
    } catch (err) {
      toast.error(describeError(err).message);
    }
  }, [put]);

  return { messages, loading, busy, send, stop, tap };
}
