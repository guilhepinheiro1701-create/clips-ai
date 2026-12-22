/** Shapes and labels shared by the Revisão queue and its detail panel. */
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
  fix_requested: 'Correção pedida',
  approved: 'Aprovado',
  archived: 'Arquivado',
};

/** Badge variant per review status, so the queue reads at a glance. */
export const STATUS_VARIANT: Record<ReviewStatus, 'default' | 'warning' | 'success' | 'muted'> = {
  pending: 'default',
  fix_requested: 'warning',
  approved: 'success',
  archived: 'muted',
};

export const POST_STATUS_LABEL: Record<string, string> = {
  scheduled: 'Agendado',
  posting: 'Postando',
  processing: 'Processando',
  published: 'Publicado',
  failed: 'Falhou',
  cancelled: 'Cancelado',
};

export const isLive = (item: ReviewItem, p: Platform) => Boolean(item.posts[p] && LIVE.includes(item.posts[p]!.status));
export const openNotesOf = (item: ReviewItem) => item.notes.filter((n) => n.status === 'open');

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
/** "há 5 minutos", "ontem": the page is in Portuguese, so its times are too. */
export function relativeTime(date: string): string {
  const diffSec = (new Date(date).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diffSec);
  if (abs < 60) return 'agora';
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diffSec / 86400), 'day');
  return new Date(date).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}
