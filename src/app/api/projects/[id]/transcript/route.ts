import { z } from 'zod';
import { prisma } from '@/lib/db';
import { json, parseQuery, route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { requireOwnedProject } from '@/services/projects';
import { fromJson } from '@/lib/json';
import type { TranscriptWord } from '@/types';

export const runtime = 'nodejs';

const query = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  // Transcripts run to thousands of segments; page them.
  limit: z.coerce.number().int().min(1).max(500).default(200),
  q: z.string().trim().max(200).optional(),
});

export const GET = route<{ id: string }>(async ({ req, user, params }) => {
  await requireOwnedProject(params.id, user.id);
  const { offset, limit, q } = parseQuery(req, query);

  const transcript = await prisma.transcript.findFirst({
    where: { video: { projectId: params.id } },
    include: { speakers: true },
  });
  if (!transcript) throw errors.notFound('Transcript');

  const where = {
    transcriptId: transcript.id,
    ...(q ? { text: { contains: q, mode: 'insensitive' as const } } : {}),
  };

  const [segments, total] = await Promise.all([
    prisma.transcriptSegment.findMany({
      where,
      orderBy: { index: 'asc' },
      skip: offset,
      take: limit,
      include: { speaker: { select: { key: true, label: true, color: true } } },
    }),
    prisma.transcriptSegment.count({ where }),
  ]);

  return json({
    transcript: {
      id: transcript.id,
      language: transcript.language,
      provider: transcript.provider,
      model: transcript.model,
      confidence: transcript.confidence,
      durationSec: transcript.durationSec,
      speakers: transcript.speakers,
    },
    segments: segments.map((s) => ({
      index: s.index,
      start: s.start,
      end: s.end,
      text: s.text,
      confidence: s.confidence,
      speaker: s.speaker,
      wordCount: fromJson<TranscriptWord[]>(s.words)?.length ?? 0,
    })),
    total,
    offset,
    limit,
  });
});
