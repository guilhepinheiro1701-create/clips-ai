/** Plan copy, kept out of the component so billing can reuse it later. */
export const PLAN_LABELS: Record<string, { label: string; description: string }> = {
  FREE: {
    label: 'Free plan',
    description: 'Everything works, with a watermark on exports and lower monthly limits.',
  },
  PRO: {
    label: 'Pro plan',
    description: 'Higher limits, watermark-free exports and three concurrent jobs.',
  },
  BUSINESS: {
    label: 'Business plan',
    description: 'The highest limits, eight concurrent jobs and long-form source support.',
  },
};
