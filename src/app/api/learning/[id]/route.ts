/** One learning preset: read it, rename it, set neurons by hand, delete it. */
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/errors';
import { json, parseBody, route } from '@/lib/api';
import { toJson } from '@/lib/json';
import { PRESET_CHOICE_WORDS, PRESET_PARAM_FIELDS, PRESET_PARAM_STARTS, presetParamsSchema, readPresetParams } from '@/lib/preset-params';
import { factorWord } from '@/lib/words';
import { NEURON_FACTORS, NEURON_MAX, NEURON_MIN, neuronsOf } from '@/services/learning';
import { factorLabel, STREAM_SCORE_FACTORS } from '@/types';
import { getStorage } from '@/storage';

export const runtime = 'nodejs';

const patchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  kind: z.enum(['shorts', 'long', 'any']).optional(),
  /** Factor -> multiplier; null for a factor goes back to the learned value. */
  overrides: z.record(z.string(), z.number().min(NEURON_MIN).max(NEURON_MAX).nullable()).optional(),
  /** Generation parameters, replaced whole; {} clears them. */
  params: presetParamsSchema.optional(),
});

async function owned(id: string, userId: string) {
  const profile = await prisma.learningProfile.findFirst({
    where: { id, userId },
    include: { examples: { orderBy: { createdAt: 'desc' } } },
  });
  if (!profile) throw errors.notFound('Learning preset');
  return profile;
}

function presetView(profile: Awaited<ReturnType<typeof owned>>) {
  const neurons = neuronsOf(profile);
  return {
    id: profile.id,
    name: profile.name,
    kind: profile.kind,
    summary: profile.summary,
    params: readPresetParams(profile.params),
    // For the phone, which draws the same controls without holding the ranges and words itself.
    paramFields: PRESET_PARAM_FIELDS.map((f) => ({ ...f, start: PRESET_PARAM_STARTS[f.key], ...(f.kind === 'choice' ? { choices: f.choices.map((c) => ({ value: c, label: PRESET_CHOICE_WORDS[c] ?? c })) } : {}) })),
    updatedAt: profile.updatedAt,
    factors: NEURON_FACTORS.map((f) => ({
      key: f,
      label: factorLabel(f),
      word: factorWord(f),
      stream: (STREAM_SCORE_FACTORS as readonly string[]).includes(f),
      value: neurons.values[f],
      learned: neurons.learned[f],
      manual: neurons.overridden.includes(f),
    })),
    examples: profile.examples.map((e) => ({
      id: e.id,
      type: e.type,
      label: e.label,
      title: e.title,
      sourceUrl: e.sourceUrl,
      excerpt: e.text ? e.text.slice(0, 280) : null,
      factors: e.factors,
      status: e.status,
      error: e.error,
      createdAt: e.createdAt,
    })),
  };
}

export const GET = route<{ id: string }>(async ({ user, params }) => json({ preset: presetView(await owned(params.id, user.id)) }));

export const PATCH = route<{ id: string }>(async ({ req, user, params }) => {
  const profile = await owned(params.id, user.id);
  const { overrides, params: generation, ...rest } = await parseBody(req, patchSchema);
  let nextOverrides: Record<string, number> | undefined;
  if (overrides) {
    nextOverrides = { ...((profile.overrides as Record<string, number> | null) ?? {}) };
    for (const [f, v] of Object.entries(overrides)) {
      if (!NEURON_FACTORS.includes(f)) throw errors.validation(`Unknown factor "${f}".`);
      if (v === null) delete nextOverrides[f];
      else nextOverrides[f] = v;
    }
  }
  await prisma.learningProfile.update({
    where: { id: profile.id },
    data: { ...rest, ...(nextOverrides ? { overrides: toJson(nextOverrides) } : {}), ...(generation ? { params: toJson(generation) } : {}) },
  });
  return json({ preset: presetView(await owned(params.id, user.id)) });
});

export const DELETE = route<{ id: string }>(async ({ user, params }) => {
  const profile = await owned(params.id, user.id);
  await prisma.learningProfile.delete({ where: { id: profile.id } });
  // Uploaded example videos live in storage, not in the table.
  await getStorage().deletePrefix(`users/${user.id}/learning/${profile.id}/`).catch(() => 0);
  return json({ deleted: true });
});
