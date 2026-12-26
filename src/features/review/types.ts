/** Shapes and labels shared by the Revisão queue and its detail panel. */
import type { Tone } from '@/components/glass';
import type { Platform } from './compose';

export type { Platform };
export const PLATFORMS: Platform[] = ['youtube', 'tiktok', 'instagram', 'facebook'];
export const LABEL: Record<Platform, string> = { youtube: 'YouTube Shorts', tiktok: 'TikTok', instagram: 'Instagram Reels', facebook: 'Facebook Reels' };
export const SHORT_LABEL: Record<Platform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' };
/** Post statuses that mean the clip is (or will be) on that network. */
export const LIVE = ['scheduled', 'posting', 'processing', 'published'];

export interface PlatformText {
  title: string;
  caption: string;
  hashtags: string[];
  privacy?: string | null;
  categoryId?: string;
  /** Two to four options; the caption is the question. */
  poll?: string[];
}

export interface PostView {
  id: string;
  status: string;
  url: string | null;
  error: string | null;
  scheduledAt?: string | null;
}

export type ReviewStatus = 'pending' | 'fix_requested' | 'approved' | 'archived';

export interface ReviewItem {
  id: string;
  status: ReviewStatus;
  message: string | null;
  texts: Partial<Record<Platform, PlatformText>>;
  clip: {
    id: string;
    title: string;
    description: string;
    hashtags: string[];
    durationSec: number;
    projectId: string;
    projectName: string;
    thumbnailKey: string | null;
    momentKind: string | null;
    score: number | null;
  };
  render: { id: string; status: string; progress: number; outputKey: string | null; ready: boolean; errorMessage: string | null } | null;
  notes: Array<{ id: string; atSec: number | null; text: string; status: string; resolution: string | null }>;
  posts: Record<Platform, PostView | null>;
  createdAt: string;
  updatedAt: string;
}

export const STATUS_LABEL: Record<ReviewStatus, string> = {
  pending: 'Para revisar',
  fix_requested: 'Ajustando',
  approved: 'Aprovado',
  archived: 'Arquivado',
};
export const STATUS_TONE: Record<ReviewStatus, Tone> = { pending: 'accent', fix_requested: 'warn', approved: 'good', archived: 'quiet' };

export const isLive = (item: ReviewItem, p: Platform) => Boolean(item.posts[p] && LIVE.includes(item.posts[p]!.status));
export const openNotesOf = (item: ReviewItem) => item.notes.filter((n) => n.status === 'open');

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
