import { z } from 'zod';

const platformText = z.object({
  title: z.string().max(300).default(''),
  // YouTube's limit; the other networks take 2,200, cut when the post goes out.
  caption: z.string().max(5000).default(''),
  hashtags: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
  privacy: z.string().max(40).nullish(),
  categoryId: z.string().max(4).optional(),
});

export const reviewTextsSchema = z.object({
  youtube: platformText.optional(),
  tiktok: platformText.optional(),
  instagram: platformText.optional(),
});
