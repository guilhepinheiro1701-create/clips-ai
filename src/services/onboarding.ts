/**
 * New-account seeding.
 *
 * A brand-new user should land on a product that already works: the caption
 * presets exist, a default brand kit exists, and the pickers are populated.
 * An empty account with nothing to choose from is a worse first run than a
 * seeded one, and none of this is fake data — they are real, editable records.
 */
import 'server-only';
import { prisma } from '@/lib/db';
import { CAPTION_PRESETS } from '@/lib/captions/presets';
import { toJson } from '@/lib/json';

/** Install the system caption presets once, globally. Idempotent. */
export async function ensureSystemCaptionStyles(): Promise<void> {
  for (const preset of CAPTION_PRESETS) {
    const existing = await prisma.captionStyle.findFirst({
      where: { presetKey: preset.key, isSystem: true },
    });

    if (existing) {
      // Keep shipped presets in sync when the code changes.
      await prisma.captionStyle.update({
        where: { id: existing.id },
        data: { name: preset.name, config: toJson(preset.config) },
      });
    } else {
      await prisma.captionStyle.create({
        data: {
          presetKey: preset.key,
          name: preset.name,
          isSystem: true,
          config: toJson(preset.config),
        },
      });
    }
  }
}

export async function seedUserDefaults(userId: string): Promise<void> {
  await ensureSystemCaptionStyles();

  const existing = await prisma.brandKit.findFirst({ where: { userId } });
  if (existing) return;

  const viral = await prisma.captionStyle.findFirst({
    where: { presetKey: 'viral', isSystem: true },
  });

  await prisma.brandKit.create({
    data: {
      userId,
      name: 'Default brand kit',
      isDefault: true,
      primaryColor: '#7c5cff',
      secondaryColor: '#22d3ee',
      textColor: '#ffffff',
      fontFamily: 'Inter',
      watermarkEnabled: false,
      captionStyleId: viral?.id ?? null,
    },
  });

  await prisma.userSettings.upsert({
    where: { userId },
    create: { userId },
    update: {},
  });
}
