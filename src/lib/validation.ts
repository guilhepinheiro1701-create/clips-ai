/**
 * Request schemas.
 *
 * Every API boundary validates through one of these — nothing reaches a service
 * unvalidated. Kept in one file so the client can import the same types.
 */
import { z } from 'zod';
import { designSchema } from '@/lib/design/schema';
import { ASPECT_RATIOS, DEFAULT_SCORE_WEIGHTS, SCORE_FACTORS } from '@/types';

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address.')
  .max(254);

export const passwordSchema = z
  .string()
  .min(8, 'Use at least 8 characters.')
  .max(200, 'That password is too long.')
  // A password made only of spaces passes a length check but is not a password.
  .refine((v) => v.trim().length >= 8, 'Use at least 8 non-space characters.');

export const signupSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name.').max(80),
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password.').max(200),
});

export const aspectRatioSchema = z.enum(ASPECT_RATIOS as [string, ...string[]]);

export const scoreWeightsSchema = z
  .object(
    Object.fromEntries(
      SCORE_FACTORS.map((f) => [f, z.number().min(0).max(10)]),
    ) as Record<(typeof SCORE_FACTORS)[number], z.ZodNumber>,
  )
  .partial()
  .default({});

export const layoutRectSchema = z.object({
  x: z.number().min(0).max(20000),
  y: z.number().min(0).max(20000),
  w: z.number().min(1).max(20000),
  h: z.number().min(1).max(20000),
});

export const layoutSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('full') }),
  z.object({
    kind: z.literal('split'),
    cam: layoutRectSchema,
    camShare: z.number().min(0.2).max(0.55),
    camPosition: z.enum(['top', 'bottom']),
  }),
  z.object({ kind: z.literal('react'), share: z.number().min(0.25).max(0.75), position: z.enum(['top', 'bottom']) }),
]);

export const audioSettingsSchema = z
  .object({
    normalize: z.boolean(),
    targetLufs: z.number().min(-24).max(-8),
    denoise: z.enum(['off', 'light', 'strong']),
    enhanceVoice: z.boolean(),
    fadeInSec: z.number().min(0).max(3),
    fadeOutSec: z.number().min(0).max(3),
    music: z
      .object({
        trackId: z.string().min(1).max(40),
        volume: z.number().min(0).max(1),
        duck: z.boolean(),
        duckLevel: z.number().min(0).max(1),
        offsetSec: z.number().min(0).max(24 * 3600),
      })
      .nullable(),
  })
  .partial();

export const processingOptionsSchema = z.object({
  language: z.string().trim().min(2).max(10).default('auto'),
  clipCount: z.enum(['auto', '3', '5', '10']).default('auto'),
  durationPreset: z.enum(['15-30', '15-45', '30-60', '60-90']).default('15-45'),
  aspectRatio: aspectRatioSchema.default('9:16'),
  captionPreset: z.string().trim().min(1).max(40).default('viral'),
  intensity: z.enum(['balanced', 'strict', 'broad']).default('balanced'),
  focus: z
    .enum(['auto', 'education', 'entertainment', 'gameplay', 'interview', 'podcast', 'motivation', 'product', 'vlog'])
    .default('auto'),
  weights: scoreWeightsSchema,
  applyBrandKit: z.boolean().default(true),
  // null means "let the detected niche decide", which is the default and not
  // the same as 0 ("never cut on action").
  speechActionBalance: z.number().min(0).max(1).nullable().default(null),
  longDurationPreset: z.enum(['5-15', '10-30', '20-60']).optional(),
  aiWatch: z.boolean().optional(),
  captions: z.boolean().optional(),
  autoZoom: z.boolean().optional(),
  instructions: z.string().trim().max(400).optional(),
  vocabulary: z.string().trim().max(400).optional(),
  rangeStartSec: z.number().min(0).max(24 * 3600).nullable().optional(),
  rangeEndSec: z.number().min(0).max(24 * 3600).nullable().optional(),
  headline: z.boolean().optional(),
  cutPauses: z.boolean().optional(),
  // A learning preset (Settings > Learning) to score and judge by.
  learningPreset: z.string().cuid().nullable().optional(),
});

export const createProjectSchema = z.object({
  name: z.string().trim().min(1, 'Give the project a name.').max(120),
  description: z.string().trim().max(1000).optional(),
  brandKitId: z.string().cuid().optional().nullable(),
  options: processingOptionsSchema,
});

export const updateProjectSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  brandKitId: z.string().cuid().nullable().optional(),
  options: processingOptionsSchema.partial().optional(),
});

/**
 * URL import. Only http(s), and never a private/loopback host — that check is
 * what stops this endpoint from becoming an SSRF pivot into the internal
 * network. See `assertPublicHttpUrl` in `src/lib/url.ts` for the runtime check.
 */
export const importUrlSchema = z.object({
  url: z
    .string()
    .trim()
    .url('Enter a valid URL.')
    .max(2048)
    .refine((v) => /^https?:\/\//i.test(v), 'Only http and https URLs are supported.'),
  filename: z.string().trim().max(200).optional(),
  /** Live-stream VODs: cut into Shorts, or into a few long videos. */
  vodMode: z.enum(['shorts', 'long']).optional(),
});

export const captionCueSchema = z.object({
  start: z.number().min(0).max(86_400),
  end: z.number().min(0).max(86_400),
  text: z.string().max(2000),
  words: z
    .array(
      z.object({
        w: z.string().max(200),
        s: z.number().min(0),
        e: z.number().min(0),
        c: z.number().min(0).max(1).optional(),
      }),
    )
    .max(400)
    .optional(),
  emphasis: z.array(z.number().int().min(0).max(400)).max(100).optional(),
});

export const captionStyleConfigSchema = z.object({
  fontFamily: z.string().trim().min(1).max(60),
  fontSize: z.number().min(8).max(300),
  fontWeight: z.number().int().min(100).max(900),
  color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/),
  highlightColor: z.string().regex(/^#[0-9a-fA-F]{3,8}$/),
  backgroundColor: z.string().regex(/^#[0-9a-fA-F]{3,8}$/),
  backgroundOpacity: z.number().min(0).max(1),
  backgroundRadius: z.number().min(0).max(100),
  strokeColor: z.string().regex(/^#[0-9a-fA-F]{3,8}$/),
  strokeWidth: z.number().min(0).max(30),
  shadowColor: z.string().regex(/^#[0-9a-fA-F]{3,8}$/),
  shadowBlur: z.number().min(0).max(50),
  shadowOffset: z.number().min(0).max(30),
  position: z.enum(['top', 'center', 'bottom']),
  marginY: z.number().min(0).max(0.9),
  maxLines: z.number().int().min(1).max(6),
  maxCharsPerLine: z.number().int().min(6).max(80),
  lineHeight: z.number().min(0.8).max(3),
  letterSpacing: z.number().min(-5).max(30),
  textCase: z.enum(['none', 'upper', 'lower']),
  animation: z.enum(['none', 'fade', 'pop', 'slide-up', 'karaoke', 'active-word', 'word-by-word']),
  highlightKeywords: z.boolean(),
  uppercaseKeywords: z.boolean(),
  wordsPerCue: z.number().int().min(0).max(20),
});

export const reframeKeyframeSchema = z.object({
  t: z.number().min(0),
  x: z.number().min(0),
  y: z.number().min(0),
  w: z.number().min(2),
  h: z.number().min(2),
});

export const textOverlaySchema = z.object({
  id: z.string().max(60),
  text: z.string().max(300),
  start: z.number().min(0),
  end: z.number().min(0),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  fontSize: z.number().min(8).max(400),
  color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/),
  backgroundColor: z.string().max(30),
  fontWeight: z.number().int().min(100).max(900),
});

export const updateClipSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(3000).optional(),
  hook: z.string().trim().max(500).optional(),
  start: z.number().min(0).max(86_400).optional(),
  end: z.number().min(0).max(86_400).optional(),
  aspectRatio: aspectRatioSchema.optional(),
  hashtags: z.array(z.string().trim().max(60)).max(20).optional(),
  keywords: z.array(z.string().trim().max(60)).max(30).optional(),
  thumbnailTime: z.number().min(0).max(86_400).optional(),
  selected: z.boolean().optional(),
  favorite: z.boolean().optional(),
  captions: z.array(captionCueSchema).max(2000).optional(),
  captionOverrides: captionStyleConfigSchema.partial().nullable().optional(),
  reframe: z
    .object({
      aspectRatio: aspectRatioSchema,
      sourceWidth: z.number().min(2),
      sourceHeight: z.number().min(2),
      strategy: z.enum(['face-tracking', 'speaker-tracking', 'motion', 'center', 'manual']),
      keyframes: z.array(reframeKeyframeSchema).min(1).max(400),
      range: z.object({ start: z.number().min(0), end: z.number().min(0) }).optional(),
      wide: z
        .array(z
            .object({
              start: z.number().min(0).max(86_400),
              end: z.number().min(0).max(86_400),
              fill: z.boolean().optional(),
              centerX: z.number().min(0).max(1).optional(),
              box: z
                .object({
                  x: z.number().min(0).max(1),
                  y: z.number().min(0).max(1),
                  w: z.number().min(0.05).max(1),
                  h: z.number().min(0.05).max(1),
                })
                .refine((b) => b.x + b.w <= 1.0001 && b.y + b.h <= 1.0001)
                .optional(),
            })
            .refine((w) => w.end > w.start))
        .max(50)
        .optional(),
    })
    .nullable()
    .optional(),
  editorState: z
    .object({
      zoom: z.number().min(1).max(3).optional(),
      overlays: z.array(textOverlaySchema).max(30).optional(),
      audio: audioSettingsSchema.nullable().optional(),
      layout: layoutSchema.nullable().optional(),
      pauses: z
        .object({
          enabled: z.boolean(),
          minPauseSec: z.number().min(0.25).max(3),
          ranges: z.array(z.object({ start: z.number().min(0), end: z.number().min(0) })).max(800),
          fillers: z.boolean().optional(),
          repeats: z.boolean().optional(),
        })
        .nullable()
        .optional(),
      // The auto-zoom plan is written by the pipeline. The editor may only
      // switch it off, never supply one.
      autoZoom: z.null().optional(),
      captionsOff: z.boolean().optional(),
      autoZoomOff: z.boolean().optional(),
      sfxOff: z.boolean().optional(),
      design: designSchema.nullable().optional(),
    })
    .optional(),
});

export const brandKitSchema = z.object({
  name: z.string().trim().min(1).max(80),
  isDefault: z.boolean().optional(),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  secondaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  textColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  fontFamily: z.string().trim().min(1).max(60),
  watermarkEnabled: z.boolean(),
  watermarkPosition: z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center']),
  watermarkOpacity: z.number().min(0).max(1),
  watermarkScale: z.number().min(0.02).max(0.5),
  captionStyleId: z.string().cuid().nullable().optional(),
});

export const captionStyleSchema = z.object({
  name: z.string().trim().min(1).max(80),
  presetKey: z.string().trim().max(40).optional(),
  config: captionStyleConfigSchema,
});

export const settingsSchema = z.object({
  theme: z.enum(['dark', 'light', 'system']).optional(),
  defaultLanguage: z.string().trim().min(2).max(10).optional(),
  defaultAspect: aspectRatioSchema.optional(),
  defaultClipCount: z.enum(['auto', '3', '5', '10']).optional(),
  defaultDuration: z.enum(['15-30', '15-45', '30-60', '60-90']).optional(),
  emailNotifications: z.boolean().optional(),
  autoApplyBrandKit: z.boolean().optional(),
  autoZoom: z.boolean().optional(),
  name: z.string().trim().min(1).max(80).optional(),
});

export const renderSchema = z.object({
  aspectRatio: aspectRatioSchema.optional(),
});

export const regenerateMetadataSchema = z.object({
  variation: z.number().int().min(0).max(20).default(0),
});

export { DEFAULT_SCORE_WEIGHTS };
