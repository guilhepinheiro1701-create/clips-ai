/**
 * The text of a post the way the most viewed clippers write it, per network.
 *
 * Read on 2026-12-25 from the 154 top clips Viewx shows on its public page:
 * 33 Shorts (1.3 to 41 million views), 18 Reels and 2 TikToks with their
 * text. What they share, and the examples: docs/AGENT_HANDOFF.md, entry 49.
 * No server code in here.
 */
export interface PostText {
  title: string;
  caption: string;
  hashtags: string[];
}

export interface PostCampaign {
  hashtag: string;
  /** Per the rules; when there is more than one, each network has its own. */
  mentions: string[];
}

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Tags for the feed, not the subject. Winners use one at most, last. */
const FEED = /^(shorts?|shortsfeed|shortsviral|shortsvideo|reels?|reelsinstagram|reelsbrasil|facebookreels|reelsfb|fyp|fy|foryou|foryoupage|paravoce|viral|explore|instagood)$/;
/** Tags that say nothing about the clip. */
const FILLER = new Set([
  'clip', 'clips', 'video', 'videos', 'learning', 'education', 'howto', 'tips', 'funny', 'fun', 'entertainment', 'interview', 'conversation',
  'insights', 'podcastclips', 'talkshow', 'motivation', 'success', 'discipline', 'product', 'startup', 'saas', 'gamer', 'clutch', 'dayinmylife', 'behindthescenes',
]);

/** How many tags the winners carry. */
const MOST = 5;

/** The campaign's tag first, then who and what the clip is about, one feed tag at most at the end. */
export function winningTags(tags: string[], campaign?: PostCampaign | null): string[] {
  const seen = new Set<string>();
  const subject: string[] = [];
  let feed: string | null = null;
  for (const raw of [campaign?.hashtag ?? '', ...tags]) {
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, '');
    const key = plain(tag);
    if (!tag || seen.has(key) || FILLER.has(key)) continue;
    seen.add(key);
    if (FEED.test(key)) feed ??= tag;
    else subject.push(tag);
  }
  const kept = subject.slice(0, feed ? MOST - 1 : MOST);
  return feed ? [...kept, feed] : kept;
}

/** YouTube cuts a title at 100 characters. */
const TITLE_MAX = 100;
const isFeed = (tag: string) => FEED.test(plain(tag));

/** A Short's title carries its tags: the campaign's, then up to two about the subject, as far as they fit whole. */
export function titleWithTags(title: string, tags: string[]): string {
  let out = title.trim();
  if (!out || out.includes('#')) return out;
  for (const tag of tags.filter((t) => !isFeed(t)).slice(0, 3)) {
    const next = `${out} #${tag}`;
    if (next.length > TITLE_MAX) break;
    out = next;
  }
  return out;
}

/**
 * A proposed text brought to the pattern. Only for texts an AI proposed or
 * that nobody wrote: what the owner typed in Revisão stays as typed.
 */
export function winningPost<T extends PostText>(platform: string, text: T, campaign?: PostCampaign | null): T {
  const hashtags = winningTags(text.hashtags, campaign);
  const title = platform === 'youtube' ? titleWithTags(text.title, hashtags) : text.title.trim();
  let caption = text.caption.trim();
  // On these networks the caption is the title: a post without one says nothing.
  if (!caption && platform !== 'youtube') caption = text.title.trim();
  // A campaign's @ is an Instagram one unless its rules say otherwise; on the other networks the same name may be someone else.
  const at = (platform === 'instagram' || platform === 'facebook') && campaign?.mentions.length === 1 ? campaign.mentions[0]! : null;
  if (at && !plain(`${title} ${caption}`).includes(plain(at))) {
    // The credit of a song closes the caption, so the @ goes in the first paragraph.
    const [first = '', ...rest] = caption.split('\n');
    caption = [`${first} ${at}`.trim(), ...rest].join('\n');
  }
  return { ...text, title, caption, hashtags };
}
