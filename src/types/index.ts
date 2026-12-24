/**
 * Shared domain types.
 *
 * These are deliberately framework-free: the same shapes travel from the AI
 * adapters through the worker, into Postgres (as JSON columns) and out to the
 * browser. Keeping them in one place is what makes providers swappable.
 */

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

export type AspectRatio = '9:16' | '1:1' | '16:9';

export const ASPECT_RATIOS: AspectRatio[] = ['9:16', '1:1', '16:9'];

export const ASPECT_DIMENSIONS: Record<AspectRatio, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '16:9': { width: 1920, height: 1080 },
};

export interface MediaProbe {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
  bitrate: number;
  sizeBytes: number;
}

// ---------------------------------------------------------------------------
// Transcription
// ---------------------------------------------------------------------------

export interface TranscriptWord {
  /** Word text, without surrounding whitespace. */
  w: string;
  /** Start time in seconds, relative to the start of the source video. */
  s: number;
  /** End time in seconds. */
  e: number;
  /** Confidence 0-1. */
  c?: number;
}

export interface TranscriptSegmentData {
  index: number;
  start: number;
  end: number;
  text: string;
  speaker: string | null;
  confidence: number;
  words?: TranscriptWord[];
}

export interface SpeakerData {
  key: string;
  label: string;
  totalSpeakingSec: number;
}

export interface TranscriptResult {
  language: string;
  provider: string;
  model: string | null;
  confidence: number;
  durationSec: number;
  fullText: string;
  segments: TranscriptSegmentData[];
  speakers: SpeakerData[];
}

// ---------------------------------------------------------------------------
// Scenes & scoring
// ---------------------------------------------------------------------------

export interface Scene {
  start: number;
  end: number;
  /** 0-1 confidence that this is a real scene boundary. */
  score: number;
}

/** The individual signals that make up a virality score. */
export const SCORE_FACTORS = [
  'hook',
  'clarity',
  'context',
  'emotion',
  'surprise',
  'information',
  'storytelling',
  'topicShift',
  'speechIntensity',
  'retention',
  'payoff',
  'selfContained',
  'cleanliness',
  'action',
  'quotable',
  'exchange',
  'hotTake',
  'visualPace',
] as const;

export type ScoreFactor = (typeof SCORE_FACTORS)[number];

export type ScoreWeights = Record<ScoreFactor, number>;

export const DEFAULT_SCORE_WEIGHTS: ScoreWeights = {
  hook: 1.6,
  clarity: 1.0,
  context: 1.1,
  emotion: 1.3,
  surprise: 1.2,
  information: 1.1,
  storytelling: 1.0,
  topicShift: 0.6,
  speechIntensity: 0.8,
  retention: 1.4,
  payoff: 1.3,
  selfContained: 1.5,
  cleanliness: 0.9,
  // Most videos are people talking, where a loudness burst means little. The
  // niche bias raises this for gameplay, where it is the whole signal.
  action: 0.45,
  // One line a viewer would repeat, or put in a caption.
  quotable: 0.9,
  // Two people sparring. Neutral for a monologue, so it never punishes one.
  exchange: 0.6,
  hotTake: 0.8,
  // Cuts per minute. A talking head is fine; a frozen screen is not.
  visualPace: 0.4,
};

export const SCORE_FACTOR_LABELS: Record<ScoreFactor, string> = {
  hook: 'Opening hook',
  clarity: 'Clarity',
  context: 'Context',
  emotion: 'Emotional intensity',
  surprise: 'Surprise',
  information: 'Information density',
  storytelling: 'Storytelling',
  topicShift: 'Topic change',
  speechIntensity: 'Speech intensity',
  retention: 'Retention potential',
  payoff: 'Payoff',
  selfContained: 'Self-contained',
  cleanliness: 'Clean audio/speech',
  action: 'Action intensity',
  quotable: 'Quotable line',
  exchange: 'Back-and-forth',
  hotTake: 'Strong opinion',
  visualPace: 'Visual pace',
};

/**
 * Factors only a live-stream clip has: they are measured off the chat replay
 * and the streamer's voice, which an ordinary video does not come with.
 */
export const STREAM_SCORE_FACTORS = [
  'chatSurge',
  'chatReaction',
  'clipRequests',
  'crowdConsensus',
  'voiceEnergy',
  'viewerClips',
  'streamerCall',
  'screenAction',
  'sustained',
  'voiceTone',
  'aiWatch',
  'aiVerdict',
] as const;
export type StreamScoreFactor = (typeof STREAM_SCORE_FACTORS)[number];

export const STREAM_FACTOR_LABELS: Record<StreamScoreFactor, string> = {
  chatSurge: 'Chat surge',
  chatReaction: 'Chat reactions',
  clipRequests: '"Clip it" requests',
  crowdConsensus: 'Chat in unison',
  voiceEnergy: 'Streamer energy',
  viewerClips: 'Clipped by viewers',
  streamerCall: 'Streamer reaction',
  screenAction: 'Action on screen',
  sustained: 'Lasting reaction',
  voiceTone: 'Screams & laughter',
  aiWatch: 'AI watching',
  aiVerdict: 'AI verdict',
};

/** A label for any factor key, stream or not. */
export function factorLabel(key: string): string {
  return (
    (SCORE_FACTOR_LABELS as Record<string, string>)[key] ??
    (STREAM_FACTOR_LABELS as Record<string, string>)[key] ??
    key
  );
}

export interface ScoreBreakdown {
  /** 0-100. */
  total: number;
  /** Raw 0-1 value per factor. Stream clips carry the stream factors too. */
  factors: Record<ScoreFactor, number> & Partial<Record<StreamScoreFactor, number>>;
  /** Short human-readable strengths, e.g. "Strong hook". */
  highlights: string[];
  weights: ScoreWeights;
  version: string;
}

// ---------------------------------------------------------------------------
// Clip candidates
// ---------------------------------------------------------------------------

export interface ClipCandidate {
  start: number;
  end: number;
  title: string;
  description: string;
  hook: string;
  reason: string;
  transcript: string;
  hashtags: string[];
  keywords: string[];
  score: ScoreBreakdown;
  /** Indices into the transcript segment array that this candidate covers. */
  segmentIndices: number[];
  thumbnailTime: number;
  /** What proposed it: the transcript heuristics, a loudness peak, the AI reading the transcript, or the stream algorithm. */
  origin?: 'speech' | 'action' | 'ai' | 'stream';
  /** The kind of moment it is (ai/moment-kinds.ts), when one was recognised. */
  kind?: string;
}

// ---------------------------------------------------------------------------
// Reframing
// ---------------------------------------------------------------------------

/** A crop window in source-pixel space at a point in time. */
export interface ReframeKeyframe {
  /** Time in seconds, relative to the start of the source video. */
  t: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ReframePlan {
  aspectRatio: AspectRatio;
  sourceWidth: number;
  sourceHeight: number;
  keyframes: ReframeKeyframe[];
  /**
   * The source-time range the plan was detected over. Absent on manual plans
   * and on plans saved before it existed.
   */
  range?: { start: number; end: number };
  /**
   * Source-time spans shown whole instead of cropped: the full frame fitted
   * to the canvas over a blurred copy of itself, to show everyone at once
   * (a wide shot), or, with `fill`, filling the canvas around centerX (0-1):
   * for a stream that switched to a full-screen camera in a split layout.
   */
  wide?: Array<{
    start: number;
    end: number;
    fill?: boolean;
    centerX?: number;
    /** Part of the source to use, normalised 0-1 (e.g. the webcam area without the game's edges). */
    box?: { x: number; y: number; w: number; h: number };
  }>;
  /** How the plan was produced, surfaced in the UI. */
  strategy: 'face-tracking' | 'speaker-tracking' | 'motion' | 'center' | 'manual';
}

export interface DetectedFace {
  t: number;
  /** Normalised 0-1 box in source space: x/y is its top-left corner. */
  x: number;
  y: number;
  w: number;
  h: number;
  confidence: number;
  speaking?: boolean;
}

// ---------------------------------------------------------------------------
// Captions
// ---------------------------------------------------------------------------

export interface CaptionCue {
  start: number;
  end: number;
  text: string;
  words?: TranscriptWord[];
  /** Word indices (into `words`) that should be emphasised. */
  emphasis?: number[];
}

/**
 * - `karaoke`: words light up as spoken and stay lit.
 * - `active-word`: the whole line on screen, only the word being said lit.
 * - `word-by-word`: one word on screen at a time.
 */
export type CaptionAnimation = 'none' | 'fade' | 'pop' | 'slide-up' | 'karaoke' | 'active-word' | 'word-by-word';
export type CaptionPosition = 'top' | 'center' | 'bottom';
export type CaptionCase = 'none' | 'upper' | 'lower';

export interface CaptionStyleConfig {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  highlightColor: string;
  /** Background behind the text block. Empty string = transparent. */
  backgroundColor: string;
  backgroundOpacity: number;
  backgroundRadius: number;
  strokeColor: string;
  strokeWidth: number;
  shadowColor: string;
  shadowBlur: number;
  shadowOffset: number;
  position: CaptionPosition;
  /** Distance from the chosen edge, as a fraction of frame height. */
  marginY: number;
  maxLines: number;
  maxCharsPerLine: number;
  lineHeight: number;
  letterSpacing: number;
  textCase: CaptionCase;
  animation: CaptionAnimation;
  /** Emphasise keywords with `highlightColor`. */
  highlightKeywords: boolean;
  uppercaseKeywords: boolean;
  /** Show at most this many words at a time (0 = whole cue). */
  wordsPerCue: number;
}

export interface CaptionPreset {
  key: string;
  name: string;
  description: string;
  config: CaptionStyleConfig;
}

// ---------------------------------------------------------------------------
// Processing options
// ---------------------------------------------------------------------------

export type ClipCountOption = 'auto' | '3' | '5' | '10';
export type DurationPreset = '15-30' | '15-45' | '30-60' | '60-90';
/** Long videos cut from a stream, in minutes. */
export type LongDurationPreset = '5-15' | '10-30' | '20-60';
export type SelectionIntensity = 'balanced' | 'strict' | 'broad';
export type ContentFocus =
  | 'auto'
  | 'education'
  | 'entertainment'
  | 'gameplay'
  | 'interview'
  | 'podcast'
  | 'motivation'
  | 'product'
  | 'vlog';

export interface ProcessingOptions {
  language: string;
  clipCount: ClipCountOption;
  durationPreset: DurationPreset;
  minDurationSec: number;
  maxDurationSec: number;
  aspectRatio: AspectRatio;
  captionPreset: string;
  intensity: SelectionIntensity;
  focus: ContentFocus;
  weights: ScoreWeights;
  applyBrandKit: boolean;
  /**
   * Where clips are allowed to come from: 0 means transcript only, 1 means
   * loudness peaks dominate. Left at null the detected niche decides, which is
   * what makes a gameplay video produce clips at all when nobody is talking.
   */
  speechActionBalance: number | null;
  /** Live-stream VODs in long mode: how long each video may run. */
  longDurationPreset?: LongDurationPreset;
  /** Stream VODs: let a model that can see watch the whole stream, like a clipper. */
  aiWatch?: boolean;
  /** Burn captions into the clips (each clip can still switch them on or off). */
  captions?: boolean;
  /** Plan punch-in zooms on loud moments (each clip can still switch it off). */
  autoZoom?: boolean;
  /**
   * What to look for, in the user's words ("the moments he talks about his
   * dad", "every clutch round"). Every AI pass reads it; empty means "the best
   * moments, whatever they are".
   */
  instructions?: string;
  /** A learning preset (services/learning.ts): its neurons and examples shape the scoring. */
  learningPreset?: string | null;
  /** Names and terms to spell right: guides transcription and titles. */
  vocabulary?: string;
  /** Only this part of the source is transcribed and clipped (seconds; null = from the start / to the end). */
  rangeStartSec?: number | null;
  rangeEndSec?: number | null;
  /** Put the clip's hook on screen over its first seconds. */
  headline?: boolean;
  /** Cut the dead air between words when the clip is made (default on). */
  cutPauses?: boolean;
  /** Clips scoring under this (0-100) are dropped; the best one is always kept. */
  minScore?: number;
  /** A learning preset's multipliers for the live-stream factors (vod/analyze.ts streamScore). */
  streamNeurons?: Partial<Record<string, number>>;
  /** How hard auto-zoom punches in (lib/preset-params.ts); 'normal' when unset. */
  zoomStrength?: 'off' | 'subtle' | 'normal' | 'strong';
  /** Long videos from a live (learning preset parameters). */
  long?: {
    minMin?: number;
    maxMin?: number;
    perActivity?: number;
    minActivityMin?: number;
    skipOpening?: boolean;
    skipClosing?: boolean;
    skipBreaks?: boolean;
  };
}

export const DEFAULT_PROCESSING_OPTIONS: ProcessingOptions = {
  language: 'auto',
  clipCount: 'auto',
  // The length most winning clips have, and their title on screen (ai/champions.ts).
  durationPreset: '15-45',
  minDurationSec: 15,
  maxDurationSec: 45,
  headline: true,
  aspectRatio: '9:16',
  captionPreset: 'viral',
  intensity: 'balanced',
  focus: 'auto',
  weights: DEFAULT_SCORE_WEIGHTS,
  applyBrandKit: true,
  speechActionBalance: null,
};

export const LONG_DURATION_PRESETS: Record<LongDurationPreset, { min: number; max: number; label: string }> = {
  '5-15': { min: 5 * 60, max: 15 * 60, label: '5–15 min' },
  '10-30': { min: 10 * 60, max: 30 * 60, label: '10–30 min' },
  '20-60': { min: 20 * 60, max: 60 * 60, label: '20–60 min' },
};

export const DURATION_PRESETS: Record<DurationPreset, { min: number; max: number; label: string }> = {
  '15-30': { min: 15, max: 30, label: '15–30s' },
  '15-45': { min: 15, max: 45, label: '15–45s' },
  '30-60': { min: 30, max: 60, label: '30–60s' },
  '60-90': { min: 60, max: 90, label: '60–90s' },
};

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

export const PIPELINE_STEPS = [
  { key: 'validate', label: 'Media validation', weight: 1 },
  { key: 'audio', label: 'Audio extraction', weight: 2 },
  { key: 'preview', label: 'Preview proxy', weight: 3 },
  { key: 'transcribe', label: 'Transcription', weight: 6 },
  { key: 'speakers', label: 'Speaker detection', weight: 1 },
  { key: 'scenes', label: 'Scene detection', weight: 3 },
  { key: 'analyze', label: 'Content analysis', weight: 3 },
  { key: 'score', label: 'Virality scoring', weight: 2 },
  { key: 'highlights', label: 'Highlight detection', weight: 1 },
  { key: 'clips', label: 'Clip generation', weight: 2 },
  { key: 'reframe', label: 'Auto reframing', weight: 3 },
  { key: 'captions', label: 'Caption generation', weight: 1 },
  { key: 'styling', label: 'Caption styling', weight: 1 },
  { key: 'thumbnails', label: 'Thumbnails', weight: 2 },
] as const;

/**
 * Steps a live-stream VOD runs before the ones above: the broadcast is read
 * whole (chat and a low-quality scan), and only then are the moments
 * downloaded at full quality and handed to the ordinary pipeline.
 */
export const VOD_PIPELINE_STEPS = [
  { key: 'vod_chat', label: 'Chat replay', weight: 3 },
  { key: 'vod_scan', label: 'Stream scan', weight: 5 },
  { key: 'vod_download', label: 'Moment download', weight: 6 },
] as const;

/** A clip extended past its stretch, or made from any point of a stream. */
export const VOD_EDIT_STEPS = [
  { key: 'vod_more', label: 'Fetch that part of the stream', weight: 6 },
  { key: 'vod_more_clip', label: 'Prepare the clip', weight: 2 },
] as const;

export type PipelineStepKey =
  | (typeof PIPELINE_STEPS)[number]['key']
  | (typeof VOD_PIPELINE_STEPS)[number]['key']
  | (typeof VOD_EDIT_STEPS)[number]['key'];

export type JobStage =
  | 'PENDING'
  | 'SCANNING'
  | 'DOWNLOADING'
  | 'UPLOADING'
  | 'VALIDATING'
  | 'TRANSCRIBING'
  | 'ANALYZING'
  | 'GENERATING_CLIPS'
  | 'REFRAMING'
  | 'RENDERING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

/** Which coarse stage each fine-grained pipeline step maps to. */
export const STEP_STAGE: Record<PipelineStepKey, JobStage> = {
  vod_chat: 'SCANNING',
  vod_scan: 'SCANNING',
  vod_download: 'DOWNLOADING',
  vod_more: 'DOWNLOADING',
  vod_more_clip: 'GENERATING_CLIPS',
  validate: 'VALIDATING',
  audio: 'VALIDATING',
  preview: 'VALIDATING',
  transcribe: 'TRANSCRIBING',
  speakers: 'TRANSCRIBING',
  scenes: 'ANALYZING',
  analyze: 'ANALYZING',
  score: 'ANALYZING',
  highlights: 'ANALYZING',
  clips: 'GENERATING_CLIPS',
  reframe: 'REFRAMING',
  captions: 'GENERATING_CLIPS',
  styling: 'GENERATING_CLIPS',
  thumbnails: 'GENERATING_CLIPS',
};

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

export interface TextOverlay {
  id: string;
  text: string;
  start: number;
  end: number;
  /** Normalised 0-1 position of the text centre within the output frame. */
  x: number;
  y: number;
  fontSize: number;
  color: string;
  backgroundColor: string;
  fontWeight: number;
}

export interface RenderSpec {
  clipId: string;
  sourceKey: string;
  start: number;
  end: number;
  aspectRatio: AspectRatio;
  reframe: ReframePlan | null;
  captions: CaptionCue[];
  captionStyle: CaptionStyleConfig;
  overlays: TextOverlay[];
  watermark: {
    key: string;
    position: string;
    opacity: number;
    scale: number;
  } | null;
  /** A constant punch-in for the whole clip, set by hand in the editor. */
  zoom: number;
  /**
   * Time-varying zoom planned from the audio. Takes precedence over `zoom`
   * when it has any movement in it — the two would otherwise compound into a
   * crop nobody asked for.
   */
  autoZoom?: { keyframes: Array<{ t: number; z: number }> } | null;
  /**
   * Audio processing. Optional so specs frozen before it existed still render —
   * they get the defaults, which is what a fresh render would get too.
   */
  audio?: Partial<import('@/lib/audio-settings').AudioSettings> | null;
  /** Full frame, or the webcam and the game stacked. Optional for older specs. */
  layout?: import('@/lib/layout').ClipLayout | null;
  /**
   * Music under the clip: the track's storage key and how it is mixed.
   * `speech` is where words are, in clip seconds (before pauses are cut);
   * the music dips there (src/lib/music.ts).
   */
  music?: {
    key: string;
    volume: number;
    duck: boolean;
    duckLevel: number;
    offsetSec: number;
    speech: Array<{ start: number; end: number }>;
  } | null;
  /** Sound effects under the voice, clip seconds before pauses are cut (src/lib/sfx.ts). */
  sfx?: import('@/lib/sfx').SfxEvent[] | null;
  /**
   * The source's dimensions. The animated zoom and the split layout both need
   * them, and without a reframe plan to borrow them from, the zoom used to fall
   * back to a constant crop without saying so.
   */
  sourceWidth?: number;
  sourceHeight?: number;
  /** Output frame rate: 60 for a 60 fps source (RENDER_FPS=auto), else 30. */
  fps?: number;
  /** Where words are, clip seconds: what the design's sounds dip under. */
  speech?: Array<{ start: number; end: number }>;
  /** Layers, b-roll, colour, effects, sounds and speed (src/lib/design). Optional for older specs. */
  design?: import('@/lib/design/schema').Design | null;
  /** The library items the design uses, by id. */
  media?: Record<string, import('@/lib/design/scene').MediaInfo & { key: string }>;
  /** Pauses cut out of the clip. Ranges are in source seconds. */
  pauses?: import('@/lib/pauses').PauseSettings | null;
}

// ---------------------------------------------------------------------------
// Capability reporting (drives DEMO MODE banners in the UI)
// ---------------------------------------------------------------------------

export interface Capabilities {
  ffmpeg: boolean;
  ffmpegVersion: string | null;
  /** The H.264 encoder renders use: a GPU's (h264_nvenc, …) or libx264. */
  videoEncoder: string | null;
  /** yt-dlp, for importing from YouTube and similar: where it was found, or what was tried. */
  ytdlp: {
    version: string | null;
    via: string | null;
    command: string | null;
    tried: string[];
    /** Browser impersonation (curl-cffi), which Kick requires. Null when unknown. */
    impersonate?: boolean | null;
  };
  storage: 'local' | 's3';
  aiProvider: string;
  aiConfigured: boolean;
  /** A local model's placement and speed, when it is loaded ("all on the GPU; writes 40 tokens/s"). */
  aiHealth?: string | null;
  transcriptionProvider: string;
  transcriptionConfigured: boolean;
  demoMode: boolean;
  reasons: string[];
}
