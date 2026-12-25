/**
 * How a post is described, the same on every screen and on the phone.
 *
 * Honesty about "published" matters: a TikTok post without a link was only
 * handed to TikTok and waits as a draft in the app's inbox.
 */
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client/api';
import type { Tone } from '@/components/glass';

export interface Post {
  id: string;
  clipId: string | null;
  projectId?: string | null;
  clipTitle: string | null;
  platform: string;
  accountName: string | null;
  title: string;
  caption?: string;
  hashtags?: string[];
  privacy?: string | null;
  status: string;
  scheduledAt: string | null;
  publishedAt: string | null;
  url: string | null;
  error: string | null;
}

/** What it takes to say how a post is doing. */
export type PostState = Pick<Post, 'platform' | 'status' | 'url'> & Partial<Pick<Post, 'privacy' | 'error'>>;
export type PostKind = 'scheduled' | 'working' | 'live' | 'draft' | 'failed' | 'cancelled';

const NAMES: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', kwai: 'Kwai', x: 'X', xcom: 'X', twitter: 'X' };
export const platformName = (p: string) => NAMES[p.toLowerCase()] ?? p;
const BADGES: Record<string, string> = { tiktok: 'TT', instagram: 'IG', youtube: 'YT', kwai: 'KW', facebook: 'FB', xcom: 'X', x: 'X' };
export const platformBadge = (p: string) => BADGES[p.toLowerCase()] ?? p.slice(0, 2).toUpperCase();
/** One hue per network, wherever views or posts are split by it. */
const HUES: Record<string, number> = { tiktok: 195, instagram: 345, youtube: 25, facebook: 255, kwai: 60, x: 285, xcom: 285 };
export const platformHue = (p: string) => HUES[p.toLowerCase()] ?? 210;

export function kindOf(p: PostState): PostKind {
  switch (p.status) {
    case 'scheduled': return 'scheduled';
    case 'posting':
    case 'processing': return 'working';
    case 'published': return p.platform === 'tiktok' && !p.url ? 'draft' : 'live';
    case 'failed': return 'failed';
    default: return 'cancelled';
  }
}
export const KIND_LABEL: Record<PostKind, string> = { scheduled: 'Agendado', working: 'Enviando', live: 'Publicado', draft: 'Na caixa do TikTok', failed: 'Falhou', cancelled: 'Cancelado' };
export const KIND_TONE: Record<PostKind, Tone> = { scheduled: 'accent', working: 'working', live: 'good', draft: 'warn', failed: 'bad', cancelled: 'quiet' };

/** What the label alone would leave unsaid. */
export function explain(p: PostState): string | null {
  switch (kindOf(p)) {
    case 'draft':
      return 'O TikTok recebeu o vídeo e avisou você na Caixa de entrada do app dele, não na pasta Rascunhos do perfil. Ele só fica público quando você publica por aquele aviso. Se já publicou, está tudo certo: o TikTok não conta para o ClipForge.';
    case 'live':
      if (!p.url) return `O ${platformName(p.platform)} aceitou o vídeo mas não devolveu link.`;
      if (p.platform !== 'youtube') return null;
      if (p.privacy === 'private') return 'Enviado como privado: só você vê.';
      if (p.privacy === 'unlisted') return 'Enviado como não listado: só quem tem o link vê.';
      return 'O YouTube pode manter envios pela API privados até o Google auditar o app. Confira no YouTube Studio.';
    case 'scheduled':
      return p.error ?? null;
    case 'failed':
      return p.error ?? `O ${platformName(p.platform)} não disse o motivo.`;
    default:
      return null;
  }
}

export const titleOf = (p: Post) => p.title?.trim() || p.clipTitle || p.caption?.split('\n')[0] || 'Clipe sem título';
export const instantOf = (p: Post) => {
  const at = p.publishedAt ?? p.scheduledAt;
  return at ? new Date(at) : null;
};
/** Out or on its way: the server refuses a second one of the same video there. */
export const isOn = (p: Post) => ['scheduled', 'posting', 'processing', 'published'].includes(p.status);

/** The posts, followed while the page is open: quickly when one is moving. */
export function usePosts(limit = 200) {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [problem, setProblem] = useState(false);
  const load = useCallback(async () => {
    try {
      setPosts((await api.get<{ posts: Post[] }>(`/api/social/posts?limit=${limit}`)).posts);
      setProblem(false);
    } catch {
      setProblem(true);
    }
  }, [limit]);
  const moving = posts?.some((p) => kindOf(p) === 'working') ?? false;
  useEffect(() => void load(), [load]);
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), moving ? 5000 : 30_000);
    return () => clearInterval(timer);
  }, [load, moving]);
  return { posts, problem, load };
}

// --- What a network asks for when posting
export const YT_CATEGORIES = [['20', 'Games'], ['24', 'Entretenimento'], ['23', 'Comédia'], ['22', 'Pessoas e blogs'], ['17', 'Esportes']] as const;
export const TT_PRIVACY: Record<string, string> = { PUBLIC_TO_EVERYONE: 'Todos', MUTUAL_FOLLOW_FRIENDS: 'Amigos', FOLLOWER_OF_CREATOR: 'Seguidores', SELF_ONLY: 'Só eu' };

/** "#a, b" as ["a", "b"]. */
export const parseTags = (s: string) => s.split(/[\s,]+/).map((t) => t.replace(/^#+/, '')).filter(Boolean);
