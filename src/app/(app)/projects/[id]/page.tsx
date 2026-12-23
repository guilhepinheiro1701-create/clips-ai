import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { ProjectView } from '@/features/projects/project-view';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const user = await requireUser().catch(() => null);
  if (!user) return { title: 'Projeto' };

  const project = await prisma.project.findFirst({
    where: { id, userId: user.id },
    select: { name: true },
  });
  return { title: project?.name ?? 'Projeto' };
}

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();

  // Check ownership on the server so an unauthorised id 404s before any
  // client-side fetch reveals that it exists.
  const exists = await prisma.project.findFirst({
    where: { id, userId: user.id },
    select: { id: true },
  });
  if (!exists) notFound();

  return <ProjectView projectId={id} />;
}
