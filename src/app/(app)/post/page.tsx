import type { Metadata } from 'next';
import { PostView } from '@/features/post/post-view';

export const metadata: Metadata = { title: 'Postar' };

export default function PostPage() {
  return <PostView />;
}
