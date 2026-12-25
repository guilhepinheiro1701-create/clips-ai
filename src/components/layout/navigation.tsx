/** Every place in the app, in the order the sidebar shows them. */
import {
  BarChart3, Brain, CalendarDays, ClipboardCheck, FolderKanban, Home, Image as ImageIcon, LayoutTemplate, Library, Palette, Send, Settings, Star, Swords, Trophy,
} from 'lucide-react';
import { Lumi } from '@/components/lumi/lumi';
import { cn } from '@/lib/utils';

export interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Match nested routes too, e.g. /projects/abc. */
  prefix?: boolean;
  section: 'main' | 'library' | 'tools';
  /** In the dock of a narrow screen, as on the phone. */
  dock?: boolean;
}

/** The app's agent has a face instead of an icon. */
const LumiFace = ({ className }: { className?: string }) => <span className={cn('grid place-items-center', className)}><Lumi size={24} still /></span>;

export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Início', icon: Home, section: 'main', dock: true },
  { href: '/lumi', label: 'Lumi', icon: LumiFace, section: 'main' },
  { href: '/review', label: 'Revisão', icon: ClipboardCheck, section: 'main', dock: true },
  { href: '/analytics', label: 'Métricas', icon: BarChart3, section: 'main', dock: true },
  { href: '/plano', label: 'Agenda', icon: CalendarDays, section: 'main', dock: true },
  { href: '/viewx', label: 'Viewx', icon: Trophy, section: 'main', dock: true },
  { href: '/rivals', label: 'Concorrentes', icon: Swords, section: 'main' },
  { href: '/post', label: 'Postar', icon: Send, section: 'main' },
  { href: '/projects', label: 'Projetos', icon: FolderKanban, prefix: true, section: 'library' },
  { href: '/library', label: 'Biblioteca', icon: Library, section: 'library' },
  { href: '/favorites', label: 'Favoritos', icon: Star, section: 'library' },
  { href: '/templates', label: 'Legendas', icon: LayoutTemplate, section: 'tools' },
  { href: '/thumbnails', label: 'Capas', icon: ImageIcon, section: 'tools' },
  { href: '/brand-kit', label: 'Brand Kit', icon: Palette, section: 'tools' },
  { href: '/learning', label: 'Aprendizado', icon: Brain, section: 'tools' },
  { href: '/settings', label: 'Ajustes', icon: Settings, section: 'tools' },
];

/** Which item the current route belongs to; the most specific match wins. */
export function activeHref(pathname: string, items: NavItem[] = NAV_ITEMS): string | null {
  let best: NavItem | null = null;
  for (const item of items) {
    const matches = item.prefix ? pathname === item.href || pathname.startsWith(`${item.href}/`) : pathname === item.href;
    if (matches && (!best || item.href.length > best.href.length)) best = item;
  }
  return best?.href ?? null;
}
