import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { ClipEditor } from '@/features/editor/clip-editor';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const user = await requireUser().catch(() => null);
  if (!user) return { title: 'Edit clip' };

  const clip = await prisma.clip.findFirst({
    where: { id, project: { userId: user.id } },
    select: { title: true },
  });
  return { title: clip ? `Editing ${clip.title}` : 'Edit clip' };
}

export default async function ClipEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();

  const clip = await prisma.clip.findFirst({
    where: { id, project: { userId: user.id } },
    select: { id: true },
  });
  if (!clip) notFound();

  return <ClipEditor clipId={id} />;
}
