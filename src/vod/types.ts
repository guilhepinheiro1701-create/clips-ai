/**
 * Shapes shared by the live-stream (VOD) side of the app.
 *
 * Times are VOD seconds — from the start of the broadcast — unless a field
 * says otherwise. The stitched source the editor works on has its own clock,
 * and `VodSection` is the only place the two meet.
 */
import type { VodPlatform } from './url';

/** What the user asked the VOD to be cut into. */
export type VodMode = 'shorts' | 'long';

export interface VodChapter {
  start: number;
  end: number;
  /** "Valorant", "Just Chatting", ... */
  title: string;
}

export interface VodInfo {
  platform: VodPlatform;
  id: string;
  url: string;
  title: string;
  channel: string | null;
  /** The channel's URL name (Twitch login, Kick slug), which APIs are keyed by. */
  channelSlug?: string | null;
  /** Kick's numeric channel id; it is what the chat history is keyed by. */
  channelId: string | null;
  durationSec: number;
  /** When the broadcast started, ISO. Kick's chat is addressed by wall clock. */
  startedAt: string | null;
  thumbnailUrl: string | null;
  chapters: VodChapter[];
  /** Categories the platform lists without times (Kick). */
  categories: string[];
  /**
   * How the VOD is read: through yt-dlp, or (Kick, when yt-dlp cannot) Kick's
   * own API and its HLS playlist. Absent on VODs imported before this existed.
   */
  backend?: 'ytdlp' | 'kick-api';
}

export interface ChatMessage {
  /** VOD seconds. */
  t: number;
  /** Who sent it; only used to count distinct chatters. */
  user: string;
  text: string;
  /** Emote names the platform marked up as emotes (not plain-text 7TV ones). */
  emotes?: string[];
}

/** A clip someone made of the broadcast, placed on the VOD's clock. */
export interface ViewerClip {
  start: number;
  end: number;
  views: number;
  title: string;
  /** Whether the platform gave the offset, or it was worked out from when the clip was made. */
  exact: boolean;
}

export interface ChatFetchResult {
  messages: ChatMessage[];
  /** Whether the whole VOD was covered, or the fetch stopped early. */
  complete: boolean;
  /** How it was read, for the job log. */
  method: string;
}

/** One kind of reaction chat has, counted per time bin. */
export const REACTION_KINDS = ['laugh', 'hype', 'shock', 'fail', 'clip', 'question', 'cringe', 'wholesome', 'rage'] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];

/**
 * The whole VOD reduced to fixed-width bins. Everything the stream algorithm
 * decides is decided from this; it is also what the timeline chart draws.
 */
export interface VodTimeline {
  binSec: number;
  durationSec: number;
  /** Chat messages per bin. Null when no chat could be read. */
  chat: number[] | null;
  /** Distinct chatters per bin. */
  chatters: number[] | null;
  /** Messages per bin that carry each reaction kind. */
  reactions: Record<ReactionKind, number[]> | null;
  /** Share of a bin's messages that repeat the bin's most common message (0-1). */
  consensus: number[] | null;
  /**
   * Messages about the channel rather than the content — bits, subs, raids,
   * giveaway entries, commands. Kept out of every count above.
   */
  noise: number[] | null;
  /** Messages shouting in text (capitals, "!!!") that carry no emote reaction. */
  excited: number[] | null;
  /** Viewer-made clips covering each bin, weighted by their views. */
  viewerClips: number[] | null;
  /** Loudness per bin in dBFS (RMS), or null when the audio was not scanned. */
  loudness: number[] | null;
  /**
   * How much the picture changes per bin (0-1, mean absolute difference of
   * a tiny greyscale frame). Null when the scan had no video.
   */
  motion: number[] | null;
  /** A tiny greyscale signature per bin, for telling layouts apart. */
  signature: number[][] | null;
  /** How bright the voice is (dB of 2–4 kHz against the whole): shouts, screams. */
  bright?: number[] | null;
  /** How hard the loudness pulses 3–8×/s against its level: laughter, cheering. */
  bursts?: number[] | null;
  /** Share of energy in the speech band (0-1): is someone talking. */
  voiced?: number[] | null;
  /** The AI watching: how much a clipper would stop here (0-1), held between frames. */
  watch?: number[] | null;
  /**
   * How much the streamer's facecam changes per bin (0-1): jumping up,
   * leaning in, hands on the head. Null without a facecam.
   */
  cam?: number[] | null;
}

export interface VodMoment {
  id: string;
  /** Where the event itself is, after taking chat's delay out. */
  peak: number;
  /** Proposed clip, VOD seconds. */
  start: number;
  end: number;
  /** 0-1, the stream algorithm's own confidence before transcript and AI. */
  strength: number;
  /** Signals at the peak, for the score breakdown and the AI prompt. */
  signals: {
    chatZ: number;
    reactionZ: number;
    audioZ: number;
    clipRequests: number;
    consensus: number;
    dominant: ReactionKind | null;
    /** Viewer-made clips overlapping the moment, and their total views. */
    viewerClips?: number;
    viewerClipViews?: number;
    /** z of the voice's brightness (screams) and of its pulsing (laughter, cheering). */
    brightZ?: number;
    burstZ?: number;
    /** What the AI saw when it watched the stream there: 0-1, and in words. */
    watchInterest?: number;
    watchTag?: string | null;
    /** How much each thermometer contributed to the verdict at the peak (shares, 0-1). */
    channels?: Partial<Record<'crowd' | 'voice' | 'screen' | 'ai' | 'viewers', number>>;
    /** z of picture change and of sudden loudness (a shout out of quiet). */
    motionZ?: number;
    /** The streamer moving on their facecam, against their normal. */
    camZ?: number;
    onsetZ?: number;
    /** Share of chat that was alerts, bits, raids or commands (0-1). */
    noiseShare?: number;
    /** Share of chat shouting in capitals or "!!!" (0-1). */
    excitedShare?: number;
    /** How long the reaction lasted after its top, in seconds. */
    sustainSec?: number;
  };
  /** The title of the most-viewed viewer clip of this moment, if any. */
  viewerClipTitle?: string | null;
  /** The chapter (game/category) the moment falls in. */
  chapter: string | null;
  /** A few chat lines from just after the moment, for context. */
  chatSample: string[];
  /** Long mode: what kind of period it is ("Valorant", "react", ...). */
  label?: string | null;
}

/**
 * A downloaded piece of the VOD and where it sits in the stitched source.
 * `start`/`end` are seconds in the stitched file; `vodStart` is where that
 * piece begins in the broadcast.
 */
export interface VodSection {
  start: number;
  end: number;
  vodStart: number;
  momentIds: string[];
}

/**
 * The timeline, cut down for drawing: a few hundred points, the series the
 * chart shows. The full per-second timeline is never stored.
 */
export interface VodChart {
  binSec: number;
  /** Chat messages per second, averaged over the bin. */
  chat: number[] | null;
  /** The combined hype score at event time (max over the bin). */
  hype: number[];
  /** dBFS, averaged over the bin. */
  loudness: number[] | null;
  /** The AI watching the stream: 0-10 per bin (max), when it watched. */
  watch?: number[] | null;
  /** What it flagged on screen, for the tooltip. */
  tags?: Array<{ t: number; tag: string }>;
}

/** What is stored on the Video row for a VOD project. */
export interface VodState {
  info: VodInfo;
  mode: VodMode;
  chat: { available: boolean; messages: number; method: string | null; reason: string | null; key: string | null } | null;
  /** Chat-to-video delay that was measured (or assumed), seconds. */
  lagSec: number | null;
  lagMeasured: boolean;
  chart: VodChart | null;
  moments: VodMoment[];
  sections: VodSection[];
  /** Clips viewers made of the broadcast, when the platform would list them. */
  viewerClips?: ViewerClip[];
  /** The quality the moments were downloaded at, so added pieces match. */
  quality?: { selector: string; height: number | null } | null;
  /** What the AI saw when it watched the stream (vod/watch.ts). */
  watch?: { stepSec: number; frames: Array<{ t: number; interest: number; tag: string; kind: string | null }> } | null;
  /** Long mode: the map of the live — opening, react, each game, closing (vod/activities.ts). */
  activities?: Array<{ start: number; end: number; kind: string; name: string; source: string }>;
}
