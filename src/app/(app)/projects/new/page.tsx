import type { Metadata } from 'next';
import { CreateProjectView } from '@/features/projects/create-project-view';

export const metadata: Metadata = { title: 'New project' };

export default function NewProjectPage() {
  return <CreateProjectView />;
}
