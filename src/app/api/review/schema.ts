import { z } from 'zod';
import { POLL_MAX, POLL_OPTION_MAX } from '@/lib/poll';

/** Refused rather than cut: half an option would go out as the option. */
export const pollSchema = z.array(z.string().trim().min(1).max(POLL_OPTION_MAX)).max(POLL_MAX).refine((o) => o.length !== 1, 'A poll needs at least two options.');

const platformText = z.object({
  title: z.string().max(300).default(''),
  // YouTube's limit; the other networks take 2,200, cut when the post goes out.
  caption: z.string().max(5000).default(''),
  hashtags: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
  privacy: z.string().max(40).nullish(),
  categoryId: z.string().max(4).optional(),
  poll: pollSchema.optional(),
});

export const reviewTextsSchema = z.object({
  youtube: platformText.optional(),
  tiktok: platformText.optional(),
  instagram: platformText.optional(),
  facebook: platformText.optional(),
});
