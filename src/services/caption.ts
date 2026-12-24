/**
 * CaptionService — resolving styles and building the cues for a clip.
 */
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import type { CaptionCue, CaptionStyleConfig, TranscriptSegmentData } from '@/types';
import { buildClipCaptions } from '@/lib/captions/build';
import { getPresetConfig, mergeCaptionStyle } from '@/lib/captions/presets';
import { fromJson, toJson } from '@/lib/json';

export class CaptionService {
  /**
   * Resolve the effective style for a clip.
   * Layering, lowest to highest priority:
   *   preset → brand kit style → saved CaptionStyle row → per-clip overrides
   */
  async resolveStyle(clipId: string): Promise<CaptionStyleConfig> {
    const clip = await prisma.clip.findUnique({
      where: { id: clipId },
      include: {
        captionStyle: true,
        project: { include: { brandKit: { include: { captionStyle: true } } } },
      },
    });
    if (!clip) return getPresetConfig('viral');

    const options = clip.project.options as { captionPreset?: string; applyBrandKit?: boolean } | null;
    let config = getPresetConfig(options?.captionPreset ?? 'viral');

    const brandStyle = clip.project.brandKit?.captionStyle;
    if (options?.applyBrandKit !== false && brandStyle) {
      config = mergeCaptionStyle(config, brandStyle.config as Partial<CaptionStyleConfig>);
    }

    // Brand colours flow into captions unless the style overrides them.
    const brandKit = clip.project.brandKit;
    if (options?.applyBrandKit !== false && brandKit) {
      config = mergeCaptionStyle(config, {
        highlightColor: brandKit.primaryColor,
        fontFamily: brandKit.fontFamily || config.fontFamily,
      });
    }

    if (clip.captionStyle) {
      config = mergeCaptionStyle(config, clip.captionStyle.config as Partial<CaptionStyleConfig>);
    }
    if (clip.captionOverrides) {
      config = mergeCaptionStyle(config, clip.captionOverrides as Partial<CaptionStyleConfig>);
    }

    return config;
  }

  /**
   * The cues for a clip. Manually edited cues win; otherwise they are derived
   * from the transcript, so a style change re-flows the text automatically.
   */
  async resolveCues(clipId: string): Promise<CaptionCue[]> {
    const clip = await prisma.clip.findUnique({ where: { id: clipId }, select: { captions: true, start: true, end: true } });
    if (!clip) return [];

    if (Array.isArray(clip.captions) && clip.captions.length) {
      return clip.captions as unknown as CaptionCue[];
    }

    return this.deriveCues(clipId, clip.start, clip.end, await this.resolveStyle(clipId));
  }

  /** Cues made from the transcript for a stretch of the source, timed from its start. */
  async deriveCues(clipId: string, start: number, end: number, style: CaptionStyleConfig): Promise<CaptionCue[]> {
    const clip = await prisma.clip.findUnique({
      where: { id: clipId },
      select: { keywords: true, project: { select: { video: { select: { transcript: { select: { id: true } } } } } } },
    });
    const transcript = clip?.project.video?.transcript;
    if (!transcript) return [];

    const segments = await prisma.transcriptSegment.findMany({
      where: { transcriptId: transcript.id, end: { gt: start }, start: { lt: end } },
      orderBy: { index: 'asc' },
    });

    return buildClipCaptions(
      segments.map<TranscriptSegmentData>((s) => ({
        index: s.index,
        start: s.start,
        end: s.end,
        text: s.text,
        speaker: null,
        confidence: s.confidence,
        words: fromJson<TranscriptSegmentData['words']>(s.words),
      })),
      start,
      end,
      style,
      { keywords: clip!.keywords },
    );
  }

  /** Persist manual caption edits. */
  async saveCues(clipId: string, cues: CaptionCue[]) {
    const cleaned = cues
      .filter((c) => c.end > c.start && c.text.trim())
      .sort((a, b) => a.start - b.start)
      .map((c) => ({
        start: c.start,
        end: c.end,
        text: c.text.trim(),
        words: c.words,
        emphasis: c.emphasis,
      }));

    await prisma.clip.update({
      where: { id: clipId },
      data: { captions: toJson(cleaned) },
    });
    return cleaned;
  }

  /** Drop manual edits so cues regenerate from the transcript. */
  async resetCues(clipId: string) {
    await prisma.clip.update({ where: { id: clipId }, data: { captions: Prisma.JsonNull } });
  }
}

export const captionService = new CaptionService();
