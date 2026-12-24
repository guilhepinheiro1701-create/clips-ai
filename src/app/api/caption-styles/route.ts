import { prisma } from '@/lib/db';
import { json, parseBody, route } from '@/lib/api';
import { captionStyleSchema } from '@/lib/validation';
import { toJson } from '@/lib/json';
import { ensureSystemCaptionStyles } from '@/services/onboarding';
import { CAPTION_FONTS, CAPTION_PRESETS } from '@/lib/captions/presets';
import { presetNote } from '@/lib/words';

export const runtime = 'nodejs';

export const GET = route(async ({ user }) => {
  await ensureSystemCaptionStyles();

  const styles = await prisma.captionStyle.findMany({
    where: { OR: [{ userId: user.id }, { isSystem: true }] },
    orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
  });

  return json({
    styles,
    presets: CAPTION_PRESETS.map((p) => ({
      key: p.key,
      name: p.name,
      description: p.description,
      note: presetNote(p),
      config: p.config,
    })),
    fonts: CAPTION_FONTS.map((f) => ({ value: f.value, label: f.label, emRatio: f.emRatio, bundled: f.bundled })),
  });
});

export const POST = route(async ({ req, user }) => {
  const body = await parseBody(req, captionStyleSchema);

  const style = await prisma.captionStyle.create({
    data: {
      userId: user.id,
      name: body.name,
      presetKey: body.presetKey ?? null,
      isSystem: false,
      config: toJson(body.config),
    },
  });

  return json({ style }, { status: 201 });
});
