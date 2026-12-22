'use client';

/**
 * One-click text for the Revisão panel: adjustments to a clip's label (title,
 * caption, hashtags) and the usual editing problems as ready-made notes.
 *
 * Label suggestions only appear when they would change something: the
 * campaign's own tags that are missing (from the Plano data, matched on the
 * project's name), the network's home hashtag, a call to comment, or a title
 * that is too long for the Shorts shelf.
 */
import { Plus, Sparkles } from 'lucide-react';
import { campaignByName } from '@/features/plan/plan-posts';
import { cn } from '@/lib/utils';
import type { Platform } from './types';

const HOME_TAG: Record<Platform, string> = { youtube: 'shorts', tiktok: 'fyp', instagram: 'reels', facebook: 'reels' };
const CTAS = ['Concorda? Comenta aí 👇', 'Marca quem precisa ver isso', 'Quer a parte 2? 👀'];
/** Titles past this get cut off on the Shorts shelf. */
const SHORT_TITLE = 60;

export const QUICK_NOTES = ['Rosto fora do quadro', 'Legenda errada', 'Corte seco', 'Começo lento', 'Áudio baixo', 'Falta contexto'];

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

export interface LabelDraft {
  title: string;
  caption: string;
  tags: string[];
}

interface Suggestion {
  id: string;
  label: string;
  hint: string;
  apply: (d: LabelDraft) => Partial<LabelDraft>;
}

function shorten(title: string) {
  const cut = title.slice(0, SHORT_TITLE);
  const space = cut.lastIndexOf(' ');
  return (space > 30 ? cut.slice(0, space) : cut).replace(/[\s,.;:-]+$/, '');
}

export function labelSuggestions(platform: Platform, d: LabelDraft, projectName: string): Suggestion[] {
  const out: Suggestion[] = [];
  const has = (tag: string) => d.tags.some((t) => norm(t) === norm(tag));
  const text = norm(`${d.title} ${d.caption}`);
  const campaign = campaignByName(projectName);

  if (campaign) {
    const tag = campaign.hashtag.replace(/^#/, '');
    if (!has(tag)) out.push({ id: 'camp-tag', label: `#${tag}`, hint: `Hashtag obrigatória da campanha ${campaign.name}`, apply: (x) => ({ tags: [tag, ...x.tags] }) });
    const missing = campaign.mentions.filter((m) => !text.includes(norm(m)));
    if (missing.length)
      out.push({
        id: 'camp-at',
        label: missing.join(' '),
        hint: `Marcações da campanha ${campaign.name}. Confira nas regras qual @ vale em cada rede.`,
        apply: (x) => ({ caption: `${x.caption.trimEnd()}${x.caption.trim() ? ' ' : ''}${missing.join(' ')}` }),
      });
  }
  if (!has(HOME_TAG[platform])) out.push({ id: 'home', label: `#${HOME_TAG[platform]}`, hint: 'Hashtag da casa nesta rede', apply: (x) => ({ tags: [...x.tags, HOME_TAG[platform]] }) });
  if (platform === 'youtube' && d.title.length > SHORT_TITLE)
    out.push({ id: 'short', label: 'Encurtar título', hint: `Corta em ${SHORT_TITLE} caracteres, sem quebrar palavra`, apply: (x) => ({ title: shorten(x.title) }) });
  if (platform === 'youtube' && d.title && d.title !== d.title.toUpperCase())
    out.push({ id: 'upper', label: 'TÍTULO EM CAIXA ALTA', hint: 'Manchete em caixa alta, como nos cortes que estouraram', apply: (x) => ({ title: x.title.toUpperCase() }) });
  if (platform !== 'youtube' && !d.caption.trim() && d.title)
    out.push({ id: 'title-cap', label: 'Usar o título como legenda', hint: 'Legenda vazia: começa pelo título', apply: (x) => ({ caption: x.title }) });
  if (!CTAS.some((c) => d.caption.includes(c)))
    for (const [i, cta] of CTAS.entries())
      out.push({ id: `cta-${i}`, label: cta, hint: 'Pergunta no fim puxa comentário', apply: (x) => ({ caption: `${x.caption.trimEnd()}\n\n${cta}`.trimStart() }) });
  return out;
}

/** A row of small chips; each one applies its change and goes away. */
export function QuickChips({
  items,
  onPick,
  icon = 'plus',
  className,
}: {
  items: Array<{ id: string; label: string; hint?: string }>;
  onPick: (id: string) => void;
  icon?: 'plus' | 'spark';
  className?: string;
}) {
  if (!items.length) return null;
  const Icon = icon === 'plus' ? Plus : Sparkles;
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)}>
      {items.map((s) => (
        <button
          key={s.id}
          type="button"
          title={s.hint}
          onClick={() => onPick(s.id)}
          className="inline-flex h-7 items-center gap-1 rounded-full border border-dashed border-border px-2.5 text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]"
        >
          <Icon className="size-3" />
          {s.label}
        </button>
      ))}
    </div>
  );
}
