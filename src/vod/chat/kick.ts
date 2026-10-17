/**
 * Kick chat replay.
 *
 * Kick's VOD player reads chat from `/api/v2/channels/{channelId}/messages`
 * with a `start_time` — wall-clock time, not an offset into the video — and
 * moves it forward a few seconds at a time. This does the same across the
 * whole broadcast, in parallel ranges, and turns each message's timestamp
 * back into a VOD offset using the broadcast's start time.
 *
 * Kick sits behind Cloudflare, which turns away clients whose TLS handshake
 * does not look like a browser's. A plain request is tried first; when that is
 * refused, the requests go through yt-dlp's own networking with browser
 * impersonation (the same thing yt-dlp needs to download from Kick at all),
 * if a Python with yt-dlp is available. Failing both, there is no chat and
 * the stream algorithm runs on the audio alone — slower to find things, and
 * the job log says so.
 */
import { lowerPriority } from '@/video/process';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ChatFetchResult, ChatMessage } from '../types';
import { splitRanges } from './twitch';

/** A request other than a plain GET: Kick's VOD playback is a JSON POST. */
export interface HttpRequestInit {
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
}

export interface HttpGetter {
  label: string;
  get(url: string, signal?: AbortSignal, init?: HttpRequestInit): Promise<{ status: number; body: string }>;
  close?(): void;
}

export interface KickChatOptions {
  channelId: string;
  /** When the broadcast started (ISO). */
  startedAt: string;
  durationSec: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  concurrency?: number;
  /** Tests point this at a stub. */
  baseUrl?: string;
  /** Overrides the plain-fetch → impersonation chain. */
  getters?: HttpGetter[];
}

export class KickChatError extends Error {
  constructor(message: string, readonly blocked = false) {
    super(message);
    this.name = 'KickChatError';
  }
}

/** Seconds the start time moves forward when a window comes back empty. */
const EMPTY_STEP_SEC = 5;

export async function fetchKickChat(options: KickChatOptions): Promise<ChatFetchResult> {
  const base = (options.baseUrl ?? 'https://kick.com').replace(/\/$/, '');
  const startMs = Date.parse(options.startedAt);
  if (!Number.isFinite(startMs)) throw new KickChatError('The VOD has no start time, so its chat cannot be lined up.');
  if (!/^\d+$/.test(options.channelId)) throw new KickChatError('The VOD has no channel id, so its chat cannot be found.');

  const urlFor = (offsetSec: number) =>
    `${base}/api/v2/channels/${options.channelId}/messages?start_time=${encodeURIComponent(
      new Date(startMs + offsetSec * 1000).toISOString(),
    )}`;

  // Find a getter Kick answers. The first request doubles as the probe.
  const getters = options.getters ?? defaultKickGetters();
  let getter: HttpGetter | null = null;
  const refusals: string[] = [];
  for (const candidate of getters) {
    try {
      const res = await candidate.get(urlFor(0), options.signal);
      if (res.status === 200 && looksLikeJson(res.body)) {
        getter = candidate;
        break;
      }
      refusals.push(`${candidate.label}: HTTP ${res.status}${looksLikeJson(res.body) ? '' : ' (not JSON — Cloudflare?)'}`);
    } catch (err) {
      if (options.signal?.aborted) throw err;
      refusals.push(`${candidate.label}: ${(err as Error).message}`);
    }
  }
  for (const g of getters) if (g !== getter) g.close?.();
  if (!getter) {
    throw new KickChatError(`Kick refused every way of reading chat (${refusals.join('; ')}).`, true);
  }

  const duration = Math.max(1, options.durationSec);
  const ranges = splitRanges(duration, options.concurrency ?? 6);
  const reached = ranges.map((r) => r.start);
  const seen = new Set<string>();
  const messages: ChatMessage[] = [];
  let failures = 0;

  const report = () => {
    const covered = ranges.reduce((sum, r, i) => sum + Math.max(0, Math.min(r.end, reached[i]) - r.start), 0);
    options.onProgress?.(Math.min(1, covered / duration));
  };

  const walk = async (index: number) => {
    const range = ranges[index];
    let offset = range.start;
    let errors = 0;
    while (offset < range.end) {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      let page: KickPage;
      try {
        const res = await getter!.get(urlFor(offset), options.signal);
        if (res.status === 429 || res.status >= 500) throw new KickChatError(`HTTP ${res.status}`);
        if (res.status !== 200) throw new KickChatError(`Kick answered ${res.status}.`, res.status === 403);
        page = parseKickPage(res.body);
        errors = 0;
      } catch (err) {
        if (options.signal?.aborted) throw err;
        if (++errors > 5) throw err;
        await new Promise((r) => setTimeout(r, 600 * 2 ** errors));
        continue;
      }

      let newest = -Infinity;
      for (const m of page) {
        const at = Date.parse(m.created_at);
        if (!Number.isFinite(at)) continue;
        const t = (at - startMs) / 1000;
        newest = Math.max(newest, t);
        if (t < range.start || t >= range.end || seen.has(m.id)) continue;
        seen.add(m.id);
        const { text, emotes } = cleanKickContent(m.content);
        if (!text) continue;
        messages.push({ t, user: m.user, text: text.slice(0, 300), ...(emotes.length ? { emotes } : {}) });
      }
      // Forward from the newest message when the page reached past where we
      // asked; otherwise a fixed step. Either way the walk always advances.
      offset = newest > offset + 0.5 ? newest + 0.001 : offset + EMPTY_STEP_SEC;
      reached[index] = offset;
      report();
    }
  };

  try {
    const results = await Promise.allSettled(ranges.map((_, i) => walk(i)));
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    failures = results.filter((r) => r.status === 'rejected').length;
    if (failures === results.length) {
      const reason = (results[0] as PromiseRejectedResult).reason as Error;
      throw reason instanceof KickChatError ? reason : new KickChatError(reason.message);
    }
  } finally {
    getter.close?.();
  }

  messages.sort((a, b) => a.t - b.t);
  return { messages, complete: failures === 0, method: `kick-api (${getter.label})` };
}

type KickPage = Array<{ id: string; created_at: string; content: string; user: string }>;

export function parseKickPage(body: string): KickPage {
  const json = JSON.parse(body) as {
    data?: { messages?: Array<{ id?: string | number; created_at?: string; content?: string; sender?: { id?: number | string; username?: string } }> };
  };
  return (json.data?.messages ?? []).map((m, i) => ({
    id: String(m.id ?? `${m.created_at}:${i}`),
    created_at: String(m.created_at ?? ''),
    content: String(m.content ?? ''),
    user: String(m.sender?.username ?? m.sender?.id ?? 'anon').toLowerCase(),
  }));
}

/** Kick writes emotes inline as `[emote:12345:KEKW]`: keep the name, note it as an emote. */
export function cleanKickContent(content: string): { text: string; emotes: string[] } {
  const emotes: string[] = [];
  const text = content
    .replace(/\[emote:\d+:([^\]]+)\]/g, (_, name: string) => {
      emotes.push(name);
      return ` ${name} `;
    })
    .replace(/\s+/g, ' ')
    .trim();
  return { text, emotes };
}

/** A plain client first, then yt-dlp's impersonating one. */
export function defaultKickGetters(): HttpGetter[] {
  return [fetchGetter(), pythonGetter()];
}

function looksLikeJson(body: string): boolean {
  const head = body.trimStart()[0];
  return head === '{' || head === '[';
}

function fetchGetter(): HttpGetter {
  return {
    label: 'direct',
    async get(url, signal, init) {
      const res = await fetch(url, {
        signal,
        method: init?.method ?? 'GET',
        body: init?.body,
        headers: {
          Accept: 'application/json',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
          ...init?.headers,
        },
      });
      return { status: res.status, body: await res.text() };
    },
  };
}

/**
 * Requests through yt-dlp's networking, which can impersonate a browser's
 * TLS handshake when curl_cffi is installed beside it. One long-lived Python
 * process takes URLs on stdin and answers on stdout, so thousands of chat
 * pages cost one interpreter start, not thousands.
 */
const PY_HELPER = `
import sys, json
from yt_dlp import YoutubeDL
from yt_dlp.networking import Request
from yt_dlp.networking.exceptions import HTTPError
try:
    from yt_dlp.networking.impersonate import ImpersonateTarget
    target = ImpersonateTarget()
except Exception:
    target = None
ydl = YoutubeDL({'quiet': True, 'no_warnings': True})
ext = {}
try:
    if target is not None and ydl._impersonate_target_available(target):
        ext = {'impersonate': target}
except Exception:
    pass
print(json.dumps({'ready': True, 'impersonate': bool(ext)}), flush=True)
for line in sys.stdin:
    req = json.loads(line)
    try:
        data = req.get('body')
        headers = {'Accept': 'application/json', **(req.get('headers') or {})}
        r = ydl.urlopen(Request(req['url'], data=data.encode() if data is not None else None, headers=headers,
                                method=req.get('method') or None, extensions=ext))
        out = {'id': req['id'], 'status': r.status, 'body': r.read().decode('utf-8', 'replace')}
    except HTTPError as e:
        out = {'id': req['id'], 'status': e.status, 'body': ''}
    except Exception as e:
        out = {'id': req['id'], 'status': 0, 'body': '', 'error': str(e)[:300]}
    print(json.dumps(out), flush=True)
`;

const PYTHONS = process.platform === 'win32' ? ['py', 'python', 'python3'] : ['python3', 'python'];

export function pythonGetter(pool = 4): HttpGetter {
  type Worker = { send: (url: string, init?: HttpRequestInit) => Promise<{ status: number; body: string }>; kill: () => void; busy: number };
  let workers: Promise<Worker[]> | null = null;
  let label = 'yt-dlp impersonation';

  const startWorker = (python: string): Promise<Worker> =>
    new Promise((resolve, reject) => {
      const child = spawn(python, ['-c', PY_HELPER], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      lowerPriority(child.pid);
      const pending = new Map<number, (v: { status: number; body: string; error?: string }) => void>();
      let next = 0;
      let ready = false;
      child.on('error', reject);
      child.on('exit', (code) => {
        if (!ready) reject(new Error(`${python} could not run yt-dlp (exit ${code})`));
        for (const r of pending.values()) r({ status: 0, body: '', error: 'helper exited' });
        pending.clear();
      });
      child.stderr.on('data', () => {});
      createInterface({ input: child.stdout }).on('line', (line) => {
        let msg: { ready?: boolean; impersonate?: boolean; id?: number; status?: number; body?: string; error?: string };
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.ready) {
          ready = true;
          if (!msg.impersonate) label = 'yt-dlp (no impersonation: install curl-cffi)';
          const worker: Worker = {
            busy: 0,
            send: (url, init) =>
              new Promise((res) => {
                const id = next++;
                pending.set(id, (v) => res(v));
                child.stdin.write(`${JSON.stringify({ id, url, method: init?.method, body: init?.body, headers: init?.headers })}\n`);
              }),
            kill: () => child.kill(),
          };
          resolve(worker);
          return;
        }
        const done = msg.id !== undefined ? pending.get(msg.id) : undefined;
        if (done) {
          pending.delete(msg.id!);
          done({ status: msg.status ?? 0, body: msg.body ?? '', error: msg.error });
        }
      });
    });

  const boot = async (): Promise<Worker[]> => {
    let lastError: unknown;
    for (const python of PYTHONS) {
      try {
        const first = await startWorker(python);
        const rest = await Promise.all(Array.from({ length: pool - 1 }, () => startWorker(python).catch(() => null)));
        return [first, ...rest.filter((w): w is Worker => w !== null)];
      } catch (err) {
        lastError = err;
      }
    }
    throw new Error(`no Python with yt-dlp found (${(lastError as Error)?.message ?? 'unknown'})`);
  };

  return {
    get label() {
      return label;
    },
    async get(url, _signal, init) {
      workers ??= boot();
      const list = await workers;
      const worker = list.reduce((a, b) => (b.busy < a.busy ? b : a));
      worker.busy++;
      try {
        const res = await worker.send(url, init);
        if (res.status === 0 && (res as { error?: string }).error) throw new Error((res as { error?: string }).error);
        return res;
      } finally {
        worker.busy--;
      }
    },
    close() {
      void workers?.then((list) => list.forEach((w) => w.kill())).catch(() => {});
    },
  };
}
