/**
 * Caption style presets.
 *
 * Each preset is a complete CaptionStyleConfig — the editor edits a copy, the
 * renderer compiles it to ASS, and the browser preview renders the same numbers
 * as CSS. One source of truth means the preview matches the export.
 */
import type { CaptionPreset, CaptionStyleConfig } from '@/types';

export const BASE_CAPTION_STYLE: CaptionStyleConfig = {
  fontFamily: 'Inter',
  fontSize: 64,
  fontWeight: 700,
  color: '#ffffff',
  highlightColor: '#7c5cff',
  backgroundColor: '#000000',
  backgroundOpacity: 0,
  backgroundRadius: 12,
  strokeColor: '#000000',
  strokeWidth: 4,
  shadowColor: '#000000',
  shadowBlur: 6,
  shadowOffset: 2,
  position: 'bottom',
  marginY: 0.16,
  maxLines: 2,
  maxCharsPerLine: 24,
  lineHeight: 1.15,
  letterSpacing: 0,
  textCase: 'none',
  animation: 'fade',
  highlightKeywords: false,
  uppercaseKeywords: false,
  wordsPerCue: 0,
};

function preset(overrides: Partial<CaptionStyleConfig>): CaptionStyleConfig {
  return { ...BASE_CAPTION_STYLE, ...overrides };
}

export const CAPTION_PRESETS: CaptionPreset[] = [
  {
    key: 'classic',
    name: 'Classic',
    description: 'Clean white subtitles with a soft shadow. Reads well on anything.',
    config: preset({
      fontSize: 54,
      fontWeight: 600,
      strokeWidth: 2,
      shadowBlur: 8,
      animation: 'fade',
      maxCharsPerLine: 32,
    }),
  },
  {
    key: 'minimal',
    name: 'Minimal',
    description: 'Small, lowercase, unobtrusive. For content that speaks for itself.',
    config: preset({
      fontSize: 42,
      fontWeight: 500,
      strokeWidth: 0,
      shadowBlur: 10,
      shadowOffset: 1,
      textCase: 'lower',
      letterSpacing: 0.5,
      animation: 'fade',
      marginY: 0.1,
      maxCharsPerLine: 38,
    }),
  },
  {
    key: 'bold',
    name: 'Bold',
    description: 'Heavy uppercase with a thick outline. Impossible to miss.',
    config: preset({
      fontSize: 72,
      fontWeight: 900,
      strokeWidth: 6,
      textCase: 'upper',
      animation: 'pop',
      maxCharsPerLine: 18,
      maxLines: 2,
    }),
  },
  {
    key: 'viral',
    name: 'Viral',
    description: 'Big uppercase with keyword highlighting — the short-form default.',
    config: preset({
      fontSize: 76,
      fontWeight: 900,
      strokeWidth: 6,
      highlightColor: '#ffe066',
      textCase: 'upper',
      animation: 'pop',
      highlightKeywords: true,
      maxCharsPerLine: 16,
      maxLines: 2,
      marginY: 0.22,
    }),
  },
  {
    key: 'podcast',
    name: 'Podcast',
    description: 'Boxed captions centred low — designed for talking heads.',
    config: preset({
      fontSize: 48,
      fontWeight: 600,
      backgroundColor: '#0b0b12',
      backgroundOpacity: 0.72,
      backgroundRadius: 16,
      strokeWidth: 0,
      shadowBlur: 0,
      animation: 'slide-up',
      maxCharsPerLine: 34,
      marginY: 0.12,
    }),
  },
  {
    key: 'highlight',
    name: 'Highlight',
    description: 'Each keyword painted in the accent colour as it is spoken.',
    config: preset({
      fontSize: 66,
      fontWeight: 800,
      highlightColor: '#22d3ee',
      strokeWidth: 4,
      animation: 'word-by-word',
      highlightKeywords: true,
      uppercaseKeywords: true,
      maxCharsPerLine: 20,
    }),
  },
  {
    key: 'karaoke',
    name: 'Karaoke',
    description: 'Words light up exactly as they are spoken, using word timings.',
    config: preset({
      fontSize: 68,
      fontWeight: 800,
      highlightColor: '#7c5cff',
      strokeWidth: 5,
      animation: 'karaoke',
      maxCharsPerLine: 20,
      maxLines: 2,
      marginY: 0.2,
    }),
  },
];

export const CAPTION_PRESET_MAP: Record<string, CaptionPreset> = Object.fromEntries(
  CAPTION_PRESETS.map((p) => [p.key, p]),
);

export function getPresetConfig(key: string): CaptionStyleConfig {
  return { ...(CAPTION_PRESET_MAP[key]?.config ?? BASE_CAPTION_STYLE) };
}

/** Merge partial overrides onto a base config, dropping unknown keys. */
export function mergeCaptionStyle(
  base: CaptionStyleConfig,
  overrides: Partial<CaptionStyleConfig> | null | undefined,
): CaptionStyleConfig {
  if (!overrides) return { ...base };
  const out = { ...base };
  for (const key of Object.keys(BASE_CAPTION_STYLE) as Array<keyof CaptionStyleConfig>) {
    const value = overrides[key];
    if (value !== undefined && value !== null) {
      (out[key] as unknown) = value;
    }
  }
  return out;
}

/** Fonts offered in the editor. Values must exist in the render environment. */
export const CAPTION_FONTS = [
  { value: 'Inter', label: 'Inter', stack: 'Inter, system-ui, sans-serif' },
  { value: 'Arial', label: 'Arial', stack: 'Arial, Helvetica, sans-serif' },
  { value: 'Impact', label: 'Impact', stack: 'Impact, Haettenschweiler, sans-serif' },
  { value: 'Georgia', label: 'Georgia', stack: 'Georgia, serif' },
  { value: 'Courier New', label: 'Courier', stack: '"Courier New", monospace' },
  { value: 'Verdana', label: 'Verdana', stack: 'Verdana, Geneva, sans-serif' },
  { value: 'Trebuchet MS', label: 'Trebuchet', stack: '"Trebuchet MS", sans-serif' },
] as const;

export function fontStack(family: string): string {
  return CAPTION_FONTS.find((f) => f.value === family)?.stack ?? `${family}, system-ui, sans-serif`;
}
