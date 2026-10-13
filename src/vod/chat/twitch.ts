/**
 * Twitch chat replay.
 *
 * Twitch has no public API for a VOD's chat. The player reads it from its own
 * GraphQL endpoint with the `VideoCommentsByOffsetOrCursor` persisted query,
 * and every chat downloader (TwitchDownloader, chat-downloader, ...) does the
 * same. Two ways to page through it:
 *
 *   - **cursor** — the next page after the last one. Exact, but Twitch now
 *     wants a browser integrity token for it under the web client id; under
 *     the client id TwitchDownloader uses it still answers.
 *   - **offset** — "comments from second N". Needs no token, but each answer
 *     is a page of ~50 comments, so a burst of more than a page within one
 *     second is sampled rather than read in full. For counting how busy chat
 *     is, that is good enough.
 *
 * The VOD is split into ranges read in parallel. Cursor paging is tried first
 * and the whole fetch drops to offsets the first time Twitch refuses it.
 *
 * Nothing here is authenticated, and no credential is ever sent: the client
 * ids are the public ones the web and app players ship with.
 */
import type { ChatFetchResult, ChatMessage } from '../types';

const GQL_URL = 'https://gql.twitch.tv/gql';
const COMMENTS_HASH = 'b70a3591ff0f4e0313d126c6a1502d79a1c02baebb288227c582044aa76adf6a';
/** TwitchDownloader's: cursor paging works under it without an integrity token. */
const CURSOR_CLIENT_ID = 'kd1unb4b3q4t58fwlpcbzcbnm76a8fp';
/** The web player's. Offset paging works under it. */
const WEB_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';

export interface TwitchChatOptions {
  durationSec: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Parallel ranges. */
  concurrency?: number;
  /** Tests point this at a stub. */
  endpoint?: string;
  fetchImpl?: typeof fetch;
}

interface GqlComment {
  id: string;
  contentOffsetSeconds: number;
  commenter: { id?: string; login?: string } | null;
  message: { fragments?: Array<{ text?: string; emote?: { emoteID?: string } | null }> } | null;
}

interface GqlPage {
  comments: Array<{ cursor: string; node: GqlComment }>;
  hasNextPage: boolean;
}

class IntegrityError extends Error {}

export class TwitchChatError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'TwitchChatError';
  }
}

export async function fetchTwitchChat(videoId: string, options: TwitchChatOptions): Promise<ChatFetchResult> {
  const endpoint = options.endpoint ?? GQL_URL;
  const doFetch = options.fetchImpl ?? fetch;
  const duration = Math.max(1, options.durationSec);
  const ranges = splitRanges(duration, options.concurrency ?? 8);

  let mode: 'cursor' | 'offset' = 'cursor';
  const seen = new Set<string>();
  const messages: ChatMessage[] = [];
  const reached = ranges.map((r) => r.start);
  let complete = true;

  const report = () => {
    const covered = ranges.reduce((sum, r, i) => sum + Math.max(0, Math.min(r.end, reached[i]) - r.start), 0);
    options.onProgress?.(Math.min(1, covered / duration));
  };

  const request = async (body: object, clientId: string): Promise<GqlPage> => {
    for (let attempt = 0; ; attempt++) {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      let res: Response;
      try {
        res = await doFetch(endpoint, {
          method: 'POST',
          headers: { 'Client-ID': clientId, 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify(body),
          signal: options.signal,
        });
      } catch (err) {
        if (options.signal?.aborted || attempt >= 4) throw err;
        await wait(500 * 2 ** attempt, options.signal);
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= 5) throw new TwitchChatError(`Twitch answered ${res.status}.`, res.status);
        await wait(800 * 2 ** attempt, options.signal);
        continue;
      }
      if (!res.ok) throw new TwitchChatError(`Twitch answered ${res.status}.`, res.status);
      const json = (await res.json()) as unknown;
      return parsePage(json);
    }
  };

  const offsetBody = (offset: number) => ({
    operationName: 'VideoCommentsByOffsetOrCursor',
    variables: { videoID: videoId, contentOffsetSeconds: Math.max(0, Math.floor(offset)) },
    extensions: { persistedQuery: { version: 1, sha256Hash: COMMENTS_HASH } },
  });
  const cursorBody = (cursor: string) => ({
    operationName: 'VideoCommentsByOffsetOrCursor',
    variables: { videoID: videoId, cursor },
    extensions: { persistedQuery: { version: 1, sha256Hash: COMMENTS_HASH } },
  });

  const take = (page: GqlPage, end: number): number => {
    let last = -1;
    for (const { node } of page.comments) {
      const t = Number(node.contentOffsetSeconds);
      if (!Number.isFinite(t)) continue;
      last = Math.max(last, t);
      if (t >= end || seen.has(node.id)) continue;
      seen.add(node.id);
      const fragments = node.message?.fragments ?? [];
      const text = fragments.map((f) => f.text ?? '').join('').trim();
      if (!text) continue;
      const emotes = fragments.filter((f) => f.emote).map((f) => (f.text ?? '').trim()).filter(Boolean);
      messages.push({
        t,
        user: (node.commenter?.login ?? node.commenter?.id ?? 'anon').toLowerCase(),
        text: text.slice(0, 300),
        ...(emotes.length ? { emotes } : {}),
      });
    }
    return last;
  };

  const walk = async (index: number) => {
    const range = ranges[index];
    let offset = range.start;
    let cursor: string | null = null;
    // Pages are bounded, so a range that never advances is a bug, not a VOD.
    for (let guard = 0; guard < 200_000; guard++) {
      if (offset >= range.end) break;
      let page: GqlPage;
      try {
        if (mode === 'cursor' && cursor) {
          page = await request(cursorBody(cursor), CURSOR_CLIENT_ID);
        } else {
          page = await request(offsetBody(offset), mode === 'cursor' ? CURSOR_CLIENT_ID : WEB_CLIENT_ID);
        }
      } catch (err) {
        // Ranges run in parallel, so another may have switched already; either
        // way this range carries on by offset from where it got to.
        if (err instanceof IntegrityError) {
          mode = 'offset';
          cursor = null;
          continue;
        }
        // Any other refusal while still on the app client id: try the web
        // player's offset paging once before giving up on chat.
        if (mode === 'cursor' && err instanceof TwitchChatError && !options.signal?.aborted) {
          mode = 'offset';
          cursor = null;
          continue;
        }
        throw err;
      }

      const last = take(page, range.end);
      if (!page.comments.length || last < 0) {
        // Nothing from here on: either the VOD's chat ends, or a quiet patch
        // the offset query skips over by itself. Either way this range is done
        // only if Twitch says there is no more.
        if (!page.hasNextPage) break;
        offset += 30;
        cursor = null;
      } else if (mode === 'cursor') {
        cursor = page.comments[page.comments.length - 1].cursor;
        offset = Math.max(offset, last);
        if (!page.hasNextPage) break;
      } else {
        // A whole page within one second: step past it rather than ask again.
        offset = last > offset ? last : offset + 1;
        if (!page.hasNextPage) break;
      }
      reached[index] = offset;
      report();
    }
    reached[index] = range.end;
    report();
  };

  const results = await Promise.allSettled(ranges.map((_, i) => walk(i)));
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (failures.length === results.length) {
    const reason = failures[0].reason as Error;
    throw reason instanceof TwitchChatError ? reason : new TwitchChatError(reason?.message ?? 'Chat download failed.');
  }
  if (failures.length) complete = false;

  messages.sort((a, b) => a.t - b.t);
  return { messages, complete, method: mode === 'cursor' ? 'twitch-gql-cursor' : 'twitch-gql-offset' };
}

function parsePage(json: unknown): GqlPage {
  const first = Array.isArray(json) ? json[0] : json;
  const root = first as {
    errors?: Array<{ message?: string; code?: string }>;
    data?: { video?: { comments?: { edges?: GqlPage['comments']; pageInfo?: { hasNextPage?: boolean } } | null } | null };
  };
  const errors = root?.errors ?? [];
  if (errors.some((e) => /integrity/i.test(`${e.code ?? ''} ${e.message ?? ''}`))) {
    throw new IntegrityError('integrity check failed');
  }
  if (root?.data && root.data.video === null) {
    throw new TwitchChatError('Twitch says this VOD does not exist, or its chat is not public.');
  }
  if (errors.length && !root?.data?.video?.comments) {
    const text = errors.map((e) => e.message ?? e.code).join('; ');
    if (/persisted ?query/i.test(text)) {
      throw new TwitchChatError('Twitch changed its chat API (unknown query hash); chat could not be read.');
    }
    throw new TwitchChatError(`Twitch refused the chat request: ${text}`);
  }
  const comments = root?.data?.video?.comments;
  return {
    comments: comments?.edges ?? [],
    hasNextPage: Boolean(comments?.pageInfo?.hasNextPage),
  };
}

export function splitRanges(duration: number, parts: number): Array<{ start: number; end: number }> {
  // At least ten minutes a range: a short VOD gains nothing from eight workers.
  const n = Math.max(1, Math.min(parts, Math.ceil(duration / 600)));
  const size = duration / n;
  return Array.from({ length: n }, (_, i) => ({
    start: Math.floor(i * size),
    end: i === n - 1 ? Math.ceil(duration) + 1 : Math.floor((i + 1) * size),
  }));
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}
