/**
 * The poll of a post. Instagram attaches a real one to a Reel's caption, which
 * is its question. TikTok's API has no poll at all and Facebook's Reels API
 * none we use, so there the options become a line asking for a comment.
 * No server code in here.
 */

/** Meta's limits: two to four options of at most 25 characters. */
export const POLL_MIN = 2;
export const POLL_MAX = 4;
export const POLL_OPTION_MAX = 25;

/** The options worth asking, or none: a poll with fewer than two is no poll. */
export function cleanPoll(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const options = [...new Set(raw.map((o) => [...String(o ?? '').trim()].slice(0, POLL_OPTION_MAX).join('').trim()).filter(Boolean))].slice(0, POLL_MAX);
  return options.length >= POLL_MIN ? options : [];
}

/** `poll_attachment` of the Instagram Graph API. */
export const pollAttachment = (options: string[]) =>
  JSON.stringify(Object.fromEntries(options.map((o, i) => [`option_${'abcd'[i]}`, o])));

/** The caption with the poll asked in words, after its first paragraph (a song's credit closes the text). */
export function withPollLine(caption: string, options: string[]): string {
  if (!options.length) return caption;
  const [first = '', ...rest] = caption.split('\n');
  const line = `Comenta aí: ${options.slice(0, -1).join(', ')} ou ${options[options.length - 1]}?`;
  return [first, line, ...rest].filter((l, i) => i > 1 || l).join('\n');
}
