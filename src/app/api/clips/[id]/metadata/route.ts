/**
 * Regenerate a clip's title, hook, description, hashtags and keywords.
 *
 * Uses the configured LLM when one exists and falls back to the deterministic
 * generator otherwise — so the "Regenerate" button always does something real,
 * and the response says which engine produced the result.
 */
import { logInPortuguese } from '@/lib/log-pt';
import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { regenerateMetadataSchema } from '@/lib/validation';
import { requireOwnedClip } from '@/services/projects';
import { resolveAIProvider } from '@/ai/registry';
import { ProviderError } from '@/ai/providers/types';
import { mergeMetadata } from '@/ai/providers/prompts';
import { clipSelect, toClipDto } from '@/services/clips';
import type { ContentFocus, ProcessingOptions } from '@/types';
import { fromJsonOr } from '@/lib/json';
import { briefText, parseStoredBrief } from '@/ai/brief';

export const runtime = 'nodejs';

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const clip = await requireOwnedClip(params.id, user.id);
  const { variation } = await parseBody(req, regenerateMetadataSchema);

  const options = fromJsonOr<Partial<ProcessingOptions>>(clip.project.options, {});
  const focus = (options.focus ?? 'auto') as ContentFocus;
  const language = options.language ?? 'auto';

  const brief = parseStoredBrief(clip.project.video?.brief);
  const videoContext = brief ? briefText(brief) : undefined;

  const { provider, fallback } = resolveAIProvider();
  let degraded: string | null = null;
  let result;

  try {
    result = await provider.generateMetadata({
      transcript: clip.transcript,
      language,
      focus,
      variation,
      videoContext,
    });
  } catch (err) {
    degraded =
      err instanceof ProviderError
        ? `${provider.label} is unavailable (${err.code}) — used the built-in generator instead.`
        : `${provider.label} failed — used the built-in generator instead.`;
    result = await fallback.generateMetadata({
      transcript: clip.transcript,
      language,
      focus,
      variation,
    });
  }

  const merged = mergeMetadata(result, clip.transcript, focus);

  const updated = await prisma.clip.update({
    where: { id: clip.id },
    data: {
      untouched: false,
      title: merged.title,
      description: merged.description,
      hook: merged.hook,
      hashtags: merged.hashtags,
      keywords: merged.keywords,
    },
    select: clipSelect,
  });

  return json({
    clip: toClipDto(updated),
    provider: degraded ? fallback.id : provider.id,
    degraded: degraded && logInPortuguese(degraded),
  });
}, { rateLimit: 'ai' });
