'use client';

/**
 * Revisão: the clips Claude edited, waiting for the owner.
 *
 * The owner plays the latest render, edits the proposed title, description
 * and hashtags per platform, leaves notes on editing problems (at the
 * video's current time or about the whole clip) and asks for a fix ("Pedir
 * correção"); Claude fixes over MCP and the item comes back with the new
 * render. Posting happens only from the buttons here, each behind a
 * confirmation: one per platform, "Postar em todas" for every connected
 * platform that does not have the clip yet, or "Só aprovar", which leaves the
 * posting time to Claude.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  Archive,
  ArchiveRestore,
  Ban,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Copy,
  ExternalLink,
  Film,
  MessageSquarePlus,
  MessageSquareWarning,
  Pencil,
  RotateCcw,
  Save,
  Send,
  SearchX,
  Trash2,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState } from '@/components/common/empty-state';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Kbd } from '@/components/ui/kbd';
import { Hint } from '@/components/ui/tooltip';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { usePageCommands } from '@/components/layout/page-commands';
import { MomentKindBadge } from '@/features/projects/moment-guide';
import { api, describeError } from '@/lib/client/api';
import { signedUrl } from '@/lib/client/media';
import { cn } from '@/lib/utils';
import type { SocialOverview } from '@/features/settings/social-card';
import { carry, checks, ComposeTextarea, HandleDirectory, HashtagInput, limitOf, PostPreview, finalText, type Draft, type HandleRow } from './compose';
import {
  LABEL,
  PLATFORMS,
  POST_STATUS_LABEL,
  STATUS_LABEL,
  STATUS_VARIANT,
  clock,
  isLive,
  openNotesOf,
  type Platform,
  type PlatformText,
  type ReviewItem,
} from './types';
import { QUICK_NOTES, QuickChips, labelSuggestions } from './quick-text';
import { DEFAULT_FILTERS, PLATFORM_ICON, ReviewFilters, ReviewQueue, ReviewStats, applyFilters, type Filters } from './review-list';

const TT_PRIVACY: Record<string, string> = {
  PUBLIC_TO_EVERYONE: 'Todos',
  MUTUAL_FOLLOW_FRIENDS: 'Amigos',
  FOLLOWER_OF_CREATOR: 'Seguidores',
  SELF_ONLY: 'Só eu',
};
const YT_CATEGORIES: Array<[string, string]> = [
  ['20', 'Jogos'],
  ['24', 'Entretenimento'],
  ['23', 'Comédia'],
  ['22', 'Pessoas e blogs'],
  ['17', 'Esportes'],
];

const tagsText = (tags: string[] = []) => tags.map((t) => `#${t}`).join(' ');
const parseTags = (s: string) =>
  s
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#+/, ''))
    .filter(Boolean);

function defaultText(item: ReviewItem, p: Platform): PlatformText {
  return (
    item.texts[p] ?? {
      title: item.clip.title,
      caption: item.clip.description,
      hashtags: item.clip.hashtags,
      privacy: p === 'youtube' ? 'public' : null,
      categoryId: '20',
    }
  );
}

type DraftMap = Record<Platform, PlatformText & { tags: string }>;
function fromItem(i: ReviewItem): DraftMap {
  return Object.fromEntries(
    PLATFORMS.map((p) => {
      const t = defaultText(i, p);
      return [p, { ...t, tags: tagsText(t.hashtags) }];
    }),
  ) as DraftMap;
}

/** What the confirmation dialog is about to do. */
type Pending = { kind: 'post'; platforms: Platform[]; all: boolean } | { kind: 'approve'; platforms: Platform[] };

function Detail({
  item,
  social,
  onItem,
  onPrev,
  onNext,
  position,
}: {
  item: ReviewItem;
  social: SocialOverview | null;
  onItem: (i: ReviewItem) => void;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  position: { index: number; total: number };
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [tab, setTab] = useState<Platform>('youtube');
  const [drafts, setDrafts] = useState<DraftMap>(() => fromItem(item));
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState('');
  const [atTime, setAtTime] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Pending | null>(null);
  const [tiktokOptions, setTiktokOptions] = useState<string[] | null>(null);
  const tiktokSelect = useRef<HTMLButtonElement>(null);
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const [directory, setDirectory] = useState<HandleRow[]>([]);
  const loadDirectory = useCallback(() => {
    void api.get<{ handles: HandleRow[] }>('/api/social/handles').then((r) => setDirectory(r.handles)).catch(() => {});
  }, []);
  useEffect(loadDirectory, [loadDirectory]);

  // New item, or the same item changed by Claude while nothing is being edited here.
  useEffect(() => {
    if (!dirty) setDrafts(fromItem(item));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, item.updatedAt]);
  useEffect(() => {
    setDirty(false);
    setNote('');
    setNow(0);
  }, [item.id]);

  // Reload the player only when there is a new render, not on every poll.
  const renderKey = item.render?.ready ? item.render.outputKey : null;
  const renderId = item.render?.id ?? null;
  useEffect(() => {
    setSrc(null);
    if (renderKey && renderId) void signedUrl(renderKey, 'render', renderId).then(setSrc).catch(() => setSrc(null));
  }, [renderKey, renderId]);

  const accounts = social?.accounts ?? [];
  const tiktokAccount = accounts.find((a) => a.platform === 'tiktok');
  useEffect(() => {
    if (!tiktokAccount || tiktokOptions) return;
    void api
      .get<{ creator: { privacy_level_options: string[] } }>(`/api/social/accounts/${tiktokAccount.id}/creator-info`)
      .then((r) => setTiktokOptions(r.creator.privacy_level_options))
      .catch(() => setTiktokOptions([]));
  }, [tiktokAccount, tiktokOptions]);

  const edit = (p: Platform, change: Partial<PlatformText & { tags: string }>) => {
    setDirty(true);
    setDrafts((d) => ({ ...d, [p]: { ...d[p], ...change } }));
  };

  const run = async (fn: () => Promise<{ item: ReviewItem }>, ok?: string) => {
    setBusy(true);
    try {
      const r = await fn();
      onItem(r.item);
      if (ok) toast.success(ok);
      return true;
    } catch (err) {
      toast.error(describeError(err).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const textsBody = () =>
    Object.fromEntries(
      PLATFORMS.map((p) => {
        const d = drafts[p];
        return [p, { title: d.title, caption: d.caption, hashtags: parseTags(d.tags), privacy: d.privacy || null, ...(d.categoryId ? { categoryId: d.categoryId } : {}) }];
      }),
    );

  const save = async () => {
    const ok = await run(() => api.patch<{ item: ReviewItem }>(`/api/review/${item.id}`, { texts: textsBody() }), 'Textos salvos');
    if (ok) setDirty(false);
    return ok;
  };

  const discard = () => {
    setDrafts(fromItem(item));
    setDirty(false);
  };

  const draftOf = (p: Platform): Draft => ({ title: drafts[p].title, caption: drafts[p].caption, hashtags: parseTags(drafts[p].tags) });

  /** Each network's limits, checked before posting, as the apps do. */
  const textsOk = (platforms: Platform[]) => {
    const bad = platforms.find((p) => checks(p, draftOf(p)).some((c) => c.level === 'error'));
    if (!bad) return true;
    setTab(bad);
    toast.error(`Arrume o texto do ${LABEL[bad]} antes (avisos em vermelho).`);
    return false;
  };

  /** Copy this network's text to the other networks, with each creator's @ there. */
  const copyToOthers = () => {
    const missing = new Set<string>();
    for (const to of PLATFORMS.filter((p) => p !== tab)) {
      const { draft, unknown } = carry(tab, to, draftOf(tab), directory);
      unknown.forEach((h) => missing.add(`@${h} (${LABEL[to]})`));
      edit(to, { title: draft.title, caption: draft.caption, tags: tagsText(draft.hashtags) });
    }
    if (missing.size) toast.warning(`Sem o @ dessa rede no diretório, mantido igual: ${[...missing].join(', ')}.`);
    else toast.success('Texto copiado para as outras redes.');
  };

  /**
   * TikTok has no default audience: the owner must pick one. Instead of a
   * server error, open the TikTok tab on the choice that is missing.
   */
  const tiktokChosen = (needed: boolean) => {
    if (!needed || drafts.tiktok.privacy) return true;
    setTab('tiktok');
    setTimeout(() => tiktokSelect.current?.focus(), 0);
    toast.error('Escolha quem pode ver no TikTok (campo destacado) e clique de novo.');
    return false;
  };

  const connected = (p: Platform) => accounts.some((a) => a.platform === p);
  const live = (p: Platform) => isLive(item, p);
  const allLeft = PLATFORMS.filter((p) => connected(p) && !live(p));

  /** Checks first, then the confirmation: posting is public and cannot be taken back from here. */
  const askPost = (platforms: Platform[], all = false) => {
    if (!platforms.length || !textsOk(platforms) || !tiktokChosen(platforms.includes('tiktok'))) return;
    setConfirm({ kind: 'post', platforms, all });
  };
  const askApprove = () => {
    if (!textsOk(allLeft) || !tiktokChosen(allLeft.includes('tiktok'))) return;
    setConfirm({ kind: 'approve', platforms: allLeft });
  };

  const confirmed = async () => {
    if (!confirm) return;
    // The text on screen is what gets posted (or what Claude will post).
    if (dirty && !(await save())) return;
    const ok =
      confirm.kind === 'post'
        ? await run(
            () => api.post<{ item: ReviewItem }>(`/api/review/${item.id}/post`, { platforms: confirm.all ? 'all' : confirm.platforms }),
            'Postagem iniciada',
          )
        : await run(() => api.post<{ item: ReviewItem }>(`/api/review/${item.id}/approve`), 'Aprovado: o Claude escolhe o horário');
    if (ok) setConfirm(null);
  };

  const changePost = async (postId: string, action: 'cancel' | 'retry') => {
    setBusy(true);
    try {
      await api.patch(`/api/social/posts/${postId}`, { action });
      onItem(await api.get<{ item: ReviewItem }>(`/api/review/${item.id}`).then((r) => r.item));
      toast.success(action === 'cancel' ? 'Agendamento cancelado' : 'Postagem na fila de novo');
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleArchive = async () => {
    const next = item.status === 'archived' ? 'pending' : 'archived';
    const ok = await run(() => api.patch<{ item: ReviewItem }>(`/api/review/${item.id}`, { status: next }));
    if (!ok) return;
    toast.success(next === 'archived' ? 'Arquivado' : 'Reaberto', {
      duration: 8000,
      action: { label: 'Desfazer', onClick: () => void run(() => api.patch<{ item: ReviewItem }>(`/api/review/${item.id}`, { status: next === 'archived' ? 'pending' : 'archived' })) },
    });
  };

  const requestFix = () => void run(() => api.post<{ item: ReviewItem }>(`/api/review/${item.id}/fix`), 'Correção pedida ao Claude');

  const addNote = async () => {
    if (!note.trim()) return;
    const atSec = atTime && video.current ? Math.round(video.current.currentTime * 10) / 10 : null;
    const ok = await run(() => api.post<{ item: ReviewItem }>(`/api/review/${item.id}/notes`, { text: note, atSec }));
    if (ok) setNote('');
  };

  /** A ready-made note, at the video's current time when that is on. */
  const addQuickNote = (text: string) => {
    const atSec = atTime && video.current ? Math.round(video.current.currentTime * 10) / 10 : null;
    void run(() => api.post<{ item: ReviewItem }>(`/api/review/${item.id}/notes`, { text, atSec }), 'Nota adicionada');
  };

  const seek = (sec: number) => {
    if (!video.current) return;
    video.current.currentTime = sec;
    void video.current.play().catch(() => {});
  };

  const openNotes = openNotesOf(item);
  const canPost = item.status !== 'fix_requested' && Boolean(item.render?.ready);
  const d = drafts[tab];
  const used = finalText(tab, draftOf(tab)).body.length;
  const problems = checks(tab, draftOf(tab));
  const tabHasError = (p: Platform) => checks(p, draftOf(p)).some((c) => c.level === 'error');
  const duration = Math.max(1, item.clip.durationSec);
  const label = { title: d.title, caption: d.caption, tags: parseTags(d.tags) };
  const suggestions = labelSuggestions(tab, label, item.clip.projectName);
  const applySuggestion = (id: string) => {
    const s = suggestions.find((x) => x.id === id);
    if (!s) return;
    const change = s.apply(label);
    edit(tab, { ...(change.title !== undefined ? { title: change.title } : {}), ...(change.caption !== undefined ? { caption: change.caption } : {}), ...(change.tags ? { tags: tagsText(change.tags) } : {}) });
  };

  const canApprove = !busy && canPost && openNotes.length === 0 && item.status !== 'approved' && allLeft.length > 0;
  const canPostAll = !busy && canPost && allLeft.length > 0;
  const canFix = !busy && openNotes.length > 0 && item.status !== 'fix_requested';

  // Ctrl+S saves the texts, as in the editor.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirty && !busy) void save();
        return;
      }
      // Single keys for the queue's main moves, as in a mail client, when not typing.
      if (e.metaKey || e.ctrlKey || e.altKey || confirm) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input,textarea,select,[contenteditable="true"],[role="dialog"],[role="listbox"],[role="combobox"]')) return;
      const key = e.key.toLowerCase();
      if (key === 'p' && canPostAll) askPost(allLeft, true);
      else if (key === 'a' && canApprove) askApprove();
      else if (key === 'e' && !busy) void toggleArchive();
      else if (key === 'c' && canFix) requestFix();
      else if (key === 'n') {
        e.preventDefault();
        noteBox.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  usePageCommands([
    { id: 'rv-post-all', label: `Postar em todas (${allLeft.length})`, icon: Send, disabled: busy || !canPost || !allLeft.length, onSelect: () => askPost(allLeft, true) },
    {
      id: 'rv-approve',
      label: 'Só aprovar (o Claude agenda)',
      icon: Check,
      disabled: busy || !canPost || openNotes.length > 0 || item.status === 'approved' || !allLeft.length,
      onSelect: askApprove,
    },
    { id: 'rv-fix', label: 'Pedir correção ao Claude', icon: Wrench, disabled: busy || !openNotes.length || item.status === 'fix_requested', onSelect: requestFix },
    { id: 'rv-note', label: 'Escrever uma nota de problema', icon: MessageSquarePlus, onSelect: () => setTimeout(() => noteBox.current?.focus(), 50) },
    { id: 'rv-save', label: 'Salvar textos', icon: Save, shortcut: 'Ctrl+S', disabled: busy || !dirty, onSelect: () => void save() },
    { id: 'rv-copy', label: 'Copiar texto para as outras redes', icon: Copy, onSelect: copyToOthers },
    { id: 'rv-editor', label: 'Abrir no editor', icon: Pencil, onSelect: () => window.location.assign(`/clips/${item.clip.id}`) },
    {
      id: 'rv-archive',
      label: item.status === 'archived' ? 'Reabrir' : 'Arquivar',
      icon: item.status === 'archived' ? ArchiveRestore : Archive,
      disabled: busy,
      onSelect: () => void toggleArchive(),
    },
  ]);

  return (
    <div className="space-y-4">
      {/* Sticky bar: what this is and the moves that matter, always in reach. */}
      <div className="sticky top-14 z-20 -mx-1 space-y-2 rounded-xl border border-border bg-background/95 px-3 py-2.5 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Badge variant={STATUS_VARIANT[item.status]}>{STATUS_LABEL[item.status]}</Badge>
          <h2 className="min-w-0 flex-1 truncate text-base font-semibold" title={item.clip.title}>
            {item.clip.title}
          </h2>
          <div className="flex items-center gap-0.5">
            <Hint label={<>Anterior <Kbd>K</Kbd></>}>
              <Button size="icon-sm" variant="ghost" onClick={onPrev ?? undefined} disabled={!onPrev} aria-label="Clip anterior">
                <ChevronLeft className="size-4" />
              </Button>
            </Hint>
            <span className="min-w-10 text-center text-xs tabular-nums text-muted-foreground">
              {position.index + 1}/{position.total}
            </span>
            <Hint label={<>Próximo <Kbd>J</Kbd></>}>
              <Button size="icon-sm" variant="ghost" onClick={onNext ?? undefined} disabled={!onNext} aria-label="Próximo clip">
                <ChevronRight className="size-4" />
              </Button>
            </Hint>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Hint label={<>Posta nas redes conectadas que faltam <Kbd>P</Kbd></>}>
            <Button size="sm" onClick={() => askPost(allLeft, true)} disabled={!canPostAll} className="active:scale-[0.97]">
              <Send className="size-4" /> Postar{allLeft.length ? ` em ${allLeft.length}` : ''}
            </Button>
          </Hint>
          <Hint label={<>Aprova sem postar agora: o Claude escolhe o horário <Kbd>A</Kbd></>}>
            <Button size="sm" variant="secondary" onClick={askApprove} disabled={!canApprove} className="active:scale-[0.97]">
              <Check className="size-4" /> {item.status === 'approved' ? 'Aprovado' : 'Aprovar'}
            </Button>
          </Hint>
          <Hint label={<>Manda as notas abertas para o Claude <Kbd>C</Kbd></>}>
            <Button size="sm" variant="outline" onClick={requestFix} disabled={!canFix} className="active:scale-[0.97]">
              <Wrench className="size-4" /> Correção{openNotes.length ? ` (${openNotes.length})` : ''}
            </Button>
          </Hint>
          <Hint label={<>{item.status === 'archived' ? 'Volta para a fila' : 'Tira da fila'} <Kbd>E</Kbd></>}>
            <Button size="sm" variant="ghost" onClick={() => void toggleArchive()} disabled={busy} className="active:scale-[0.97]">
              {item.status === 'archived' ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
              {item.status === 'archived' ? 'Reabrir' : 'Arquivar'}
            </Button>
          </Hint>
          <span className="flex-1" />
          <span className="hidden items-center gap-2 text-xs text-muted-foreground md:flex">
            <MomentKindBadge kind={item.clip.momentKind} />
            {item.clip.score !== null && <span>Score <span className="font-medium tabular-nums text-foreground">{Math.round(item.clip.score)}</span></span>}
            <Link href={`/projects/${item.clip.projectId}`} className="max-w-40 truncate hover:text-foreground">
              {item.clip.projectName}
            </Link>
          </span>
          <Button asChild size="sm" variant="ghost">
            <Link href={`/clips/${item.clip.id}`}>
              <Pencil className="size-3.5" /> Editor
            </Link>
          </Button>
        </div>
        {(!item.render?.ready || item.status === 'fix_requested' || item.status === 'approved') && (
          <p className={cn('text-xs', item.status === 'approved' ? 'text-success' : 'text-muted-foreground')}>
            {item.status === 'fix_requested'
              ? `Esperando o Claude corrigir ${openNotes.length} ${openNotes.length === 1 ? 'nota' : 'notas'}: postar fica para depois.`
              : item.status === 'approved'
                ? 'Aprovado. O Claude escolhe o horário e agenda nas redes que ainda não têm este clip.'
                : 'Só dá para postar depois da renderização.'}
          </p>
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <div className="space-y-4">
          <div className="overflow-hidden rounded-xl border border-border bg-black">
            {src ? (
              <video
                ref={video}
                key={src}
                src={src}
                controls
                playsInline
                onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
                className="mx-auto max-h-[480px] w-full bg-black"
                aria-label="Clip editado"
              />
            ) : (
              <div className="flex aspect-[9/16] max-h-[480px] w-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-white/70">
                {item.render?.status === 'FAILED' ? (
                  <>
                    <TriangleAlert className="size-6 text-destructive" />
                    <p>A renderização falhou{item.render.errorMessage ? `: ${item.render.errorMessage}` : '.'}</p>
                  </>
                ) : item.render?.status === 'COMPLETED' ? (
                  <>
                    <TriangleAlert className="size-6 text-warning" />
                    <p>O render terminou, mas o arquivo não está disponível. Renderize de novo no editor.</p>
                  </>
                ) : item.render ? (
                  <>
                    <Film className="size-6 animate-pulse" />
                    <p>
                      Renderizando… <AnimatedNumber value={Math.round(item.render.progress)} suffix="%" />
                    </p>
                    <Progress value={item.render.progress} indeterminate={item.render.progress === 0} className="h-1 w-40" />
                  </>
                ) : (
                  <>
                    <Film className="size-6" />
                    <p>Ainda não renderizado</p>
                  </>
                )}
              </div>
            )}
          </div>

          {/* The notes on the clip's own timeline: click one to jump to it. */}
          {item.notes.some((n) => n.atSec !== null) && (
            <div className="relative h-6 rounded-md bg-muted" aria-label="Notas na linha do tempo">
              <div className="absolute inset-y-0 left-0 rounded-md bg-foreground/10" style={{ width: `${Math.min(100, (now / duration) * 100)}%` }} />
              {item.notes
                .filter((n) => n.atSec !== null)
                .map((n) => (
                  <Hint key={n.id} label={`${clock(n.atSec!)} · ${n.text}`}>
                    <button
                      type="button"
                      onClick={() => seek(n.atSec!)}
                      aria-label={`Ir para a nota em ${clock(n.atSec!)}`}
                      className={cn(
                        'absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-background transition-transform hover:scale-125',
                        n.status === 'open' ? 'bg-warning' : 'bg-success',
                      )}
                      style={{ left: `${Math.min(100, (n.atSec! / duration) * 100)}%` }}
                    />
                  </Hint>
                ))}
            </div>
          )}

          {item.message && (
            <div className="flex gap-3 rounded-xl border border-border bg-card p-3 text-sm">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                <Bot className="size-4" />
              </span>
              <p className="leading-relaxed">
                <span className="font-medium">Claude: </span>
                {item.message}
              </p>
            </div>
          )}

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <MessageSquareWarning className="size-4" /> Problemas na edição
                {openNotes.length > 0 && (
                  <Badge variant="warning" className="ml-auto">
                    <AnimatedNumber value={openNotes.length} /> {openNotes.length === 1 ? 'aberta' : 'abertas'}
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <Textarea
                ref={noteBox}
                value={note}
                rows={2}
                maxLength={2000}
                placeholder="Ex.: o rosto sai do quadro aqui; legenda errada"
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void addNote();
                  }
                }}
              />
              <QuickChips
                icon="spark"
                items={QUICK_NOTES.map((t) => ({ id: t, label: t, hint: 'Adiciona esta nota agora' }))}
                onPick={(t) => !busy && addQuickNote(t)}
              />
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-xs">
                  <Switch checked={atTime} onCheckedChange={setAtTime} aria-label="Marcar no tempo atual do vídeo" />
                  {atTime ? (
                    <span>
                      Em <span className="font-mono tabular-nums">{clock(now)}</span>
                    </span>
                  ) : (
                    'Sobre o clip todo'
                  )}
                </label>
                <span className="flex-1" />
                <Hint label={<>Ctrl+Enter · <Kbd>N</Kbd> escreve uma nota</>}>
                  <Button size="sm" variant="outline" onClick={() => void addNote()} disabled={busy || !note.trim()}>
                    <MessageSquarePlus className="size-4" /> Adicionar nota
                  </Button>
                </Hint>
              </div>
              <ul className="space-y-2">
                <AnimatePresence initial={false}>
                  {item.notes.map((n) => (
                    <motion.li
                      key={n.id}
                      layout
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.18 }}
                      className={cn('overflow-hidden rounded-lg border border-border p-2.5 text-sm', n.status === 'resolved' && 'bg-muted/40')}
                    >
                      <div className="flex items-start gap-2">
                        {n.atSec !== null ? (
                          <button
                            type="button"
                            className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs tabular-nums hover:bg-accent"
                            onClick={() => seek(n.atSec!)}
                            aria-label={`Ir para ${clock(n.atSec)}`}
                          >
                            {clock(n.atSec)}
                          </button>
                        ) : (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">geral</span>
                        )}
                        <span className={cn('flex-1', n.status === 'resolved' && 'text-muted-foreground line-through decoration-muted-foreground/40')}>{n.text}</span>
                        {n.status === 'resolved' ? (
                          <Check className="size-4 shrink-0 text-success" aria-label="Resolvida" />
                        ) : (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="size-7"
                            aria-label="Apagar nota"
                            disabled={busy}
                            onClick={() => void run(() => api.delete<{ item: ReviewItem }>(`/api/review/${item.id}/notes/${n.id}`))}
                          >
                            <Trash2 className="size-3.5 text-muted-foreground" />
                          </Button>
                        )}
                      </div>
                      {n.resolution && <p className="mt-1.5 border-l-2 border-success/50 pl-2 text-xs text-muted-foreground">Correção: {n.resolution}</p>}
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
              <CardTitle className="text-base">Título, descrição e hashtags</CardTitle>
              <AnimatePresence>
                {dirty && (
                  <motion.span initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }}>
                    <Badge variant="warning">Não salvo</Badge>
                  </motion.span>
                )}
              </AnimatePresence>
            </CardHeader>
            <CardContent className="space-y-3">
              <Tabs value={tab} onValueChange={(v) => setTab(v as Platform)}>
                <TabsList className="grid w-full grid-cols-3">
                  {PLATFORMS.map((p) => {
                    const Icon = PLATFORM_ICON[p];
                    return (
                      <TabsTrigger key={p} value={p} className="relative gap-1.5 text-xs">
                        <Icon className="size-3.5" />
                        <span className="hidden sm:inline">{LABEL[p]}</span>
                        {tabHasError(p) && <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-destructive" aria-label="Com erro" />}
                      </TabsTrigger>
                    );
                  })}
                </TabsList>
              </Tabs>
              <div className="space-y-3">
                  {tab === 'youtube' && (
                    <div className="space-y-1">
                      <div className="flex items-baseline justify-between">
                        <Label htmlFor="rv-title">Título</Label>
                        <span className={cn('text-xs tabular-nums', d.title.length > 90 ? 'text-warning' : 'text-muted-foreground')}>{d.title.length}/100</span>
                      </div>
                      <Input id="rv-title" value={d.title} maxLength={100} onChange={(e) => edit(tab, { title: e.target.value })} />
                    </div>
                  )}
                  <div className="space-y-1">
                    <div className="flex items-baseline justify-between">
                      <Label htmlFor="rv-caption">{tab === 'youtube' ? 'Descrição' : 'Legenda'}</Label>
                      <span className={cn('text-xs tabular-nums', used > limitOf(tab) ? 'text-destructive' : 'text-muted-foreground')}>
                        {used.toLocaleString('pt-BR')}/{limitOf(tab).toLocaleString('pt-BR')}
                      </span>
                    </div>
                    <ComposeTextarea key={tab} id="rv-caption" platform={tab} value={d.caption} onChange={(v) => edit(tab, { caption: v })} />
                    <p className="text-xs text-muted-foreground">Digite # ou @ para ver sugestões do {LABEL[tab]}.</p>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="rv-tags">Hashtags</Label>
                    <HashtagInput key={tab} id="rv-tags" platform={tab} value={parseTags(d.tags)} onChange={(v) => edit(tab, { tags: tagsText(v) })} />
                  </div>
                  {suggestions.length > 0 && (
                    <div className="space-y-1.5 rounded-lg bg-muted/40 p-2.5">
                      <p className="text-xs font-medium text-muted-foreground">Ajustes rápidos</p>
                      <QuickChips items={suggestions} onPick={applySuggestion} />
                    </div>
                  )}
                  {problems.length > 0 && (
                    <ul className="space-y-1 text-xs">
                      {problems.map((c) => (
                        <li key={c.text} className={cn('flex items-start gap-1', c.level === 'error' ? 'text-destructive' : 'text-warning')}>
                          <TriangleAlert className="mt-0.5 size-3 shrink-0" /> {c.text}
                        </li>
                      ))}
                    </ul>
                  )}
                  {tab === 'youtube' && (
                    <div className="grid grid-cols-2 gap-2">
                      <Select value={d.privacy ?? 'public'} onValueChange={(v) => edit(tab, { privacy: v })}>
                        <SelectTrigger aria-label="Visibilidade no YouTube" className="h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="public">Público</SelectItem>
                          <SelectItem value="unlisted">Não listado</SelectItem>
                          <SelectItem value="private">Privado</SelectItem>
                        </SelectContent>
                      </Select>
                      <Select value={d.categoryId ?? '20'} onValueChange={(v) => edit(tab, { categoryId: v })}>
                        <SelectTrigger aria-label="Categoria no YouTube" className="h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {YT_CATEGORIES.map(([id, name]) => (
                            <SelectItem key={id} value={id}>
                              {name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  {tab === 'tiktok' && (
                    <Select value={d.privacy ?? ''} onValueChange={(v) => edit(tab, { privacy: v || null })}>
                      <SelectTrigger
                        ref={tiktokSelect}
                        aria-label="Quem pode ver no TikTok"
                        className={cn('h-9', !d.privacy && 'border-destructive text-muted-foreground')}
                      >
                        <SelectValue placeholder="Quem pode ver?" />
                      </SelectTrigger>
                      <SelectContent>
                        {(tiktokOptions ?? []).map((o) => (
                          <SelectItem key={o} value={o}>
                            {TT_PRIVACY[o] ?? o}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  <Collapsible className="rounded-lg border border-border">
                    <CollapsibleTrigger className="group flex w-full items-center justify-between px-3 py-2 text-sm hover:bg-accent/40">
                      Prévia no {LABEL[tab]}
                      <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
                    </CollapsibleTrigger>
                    <CollapsibleContent className="border-t border-border p-2">
                      <PostPreview platform={tab} draft={draftOf(tab)} account={accounts.find((a) => a.platform === tab) ?? null} />
                    </CollapsibleContent>
                  </Collapsible>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void save()} disabled={busy || !dirty}>
                  <Save className="size-4" /> Salvar textos
                </Button>
                {dirty && (
                  <Button size="sm" variant="ghost" onClick={discard} disabled={busy}>
                    <RotateCcw className="size-4" /> Descartar
                  </Button>
                )}
                <Hint label="Copia título, legenda e hashtags, trocando cada @ pelo @ do mesmo canal em cada rede">
                  <Button size="sm" variant="ghost" onClick={copyToOthers}>
                    <Copy className="size-4" /> Copiar para as outras redes
                  </Button>
                </Hint>
              </div>
              <Collapsible className="rounded-lg border border-border">
                <CollapsibleTrigger className="group flex w-full items-center justify-between px-3 py-2 text-sm hover:bg-accent/40">
                  Canais e seus @ em cada rede ({new Set(directory.map((r) => r.name.toLowerCase())).size})
                  <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
                </CollapsibleTrigger>
                <CollapsibleContent className="border-t border-border p-3">
                  <HandleDirectory rows={directory} onChanged={loadDirectory} />
                </CollapsibleContent>
              </Collapsible>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Redes</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <ul className="divide-y divide-border rounded-lg border border-border">
                {PLATFORMS.map((p) => {
                  const post = item.posts[p];
                  const Icon = PLATFORM_ICON[p];
                  return (
                    <li key={p} className="flex flex-wrap items-center gap-2 p-2.5 text-sm">
                      <Icon className="size-4 text-muted-foreground" />
                      <span className="font-medium">{LABEL[p]}</span>
                      {post && (
                        <Badge
                          variant={
                            post.status === 'failed' ? 'destructive' : post.status === 'published' ? 'success' : post.status === 'cancelled' ? 'muted' : 'default'
                          }
                        >
                          {POST_STATUS_LABEL[post.status] ?? post.status}
                        </Badge>
                      )}
                      {post?.status === 'scheduled' && post.scheduledAt && (
                        <span className="text-xs text-muted-foreground">
                          {new Date(post.scheduledAt).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                      <span className="flex-1" />
                      {post?.url && (
                        <Button asChild size="sm" variant="ghost">
                          <a href={post.url} target="_blank" rel="noreferrer">
                            Abrir <ExternalLink className="size-3" />
                          </a>
                        </Button>
                      )}
                      {post?.status === 'scheduled' && (
                        <Button size="sm" variant="ghost" onClick={() => void changePost(post.id, 'cancel')} disabled={busy}>
                          <Ban className="size-3.5" /> Cancelar
                        </Button>
                      )}
                      {(post?.status === 'failed' || post?.status === 'cancelled') && connected(p) && (
                        <Button size="sm" variant="outline" onClick={() => void changePost(post.id, 'retry')} disabled={busy || !canPost}>
                          <RotateCcw className="size-3.5" /> Tentar de novo
                        </Button>
                      )}
                      {!connected(p) ? (
                        <Link href="/settings#social" className="text-xs text-muted-foreground underline">
                          Conectar conta
                        </Link>
                      ) : (
                        !live(p) &&
                        !(post?.status === 'failed' || post?.status === 'cancelled') && (
                          <Button size="sm" variant="outline" onClick={() => askPost([p])} disabled={busy || !canPost}>
                            <Send className="size-3.5" /> Postar
                          </Button>
                        )
                      )}
                      {post?.error && <p className="w-full text-xs text-destructive">{post.error}</p>}
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={
          confirm?.kind === 'approve'
            ? 'Aprovar sem postar agora?'
            : `Postar em ${confirm?.platforms.map((p) => LABEL[p]).join(', ')}?`
        }
        description={
          confirm?.kind === 'approve'
            ? `O Claude vai escolher o horário e agendar em ${confirm.platforms.map((p) => LABEL[p]).join(', ')} com os textos desta tela.`
            : 'O clip vai ao ar com os textos desta tela. Cada vídeo é postado uma vez por rede.'
        }
        confirmLabel={confirm?.kind === 'approve' ? 'Aprovar' : 'Postar'}
        loading={busy}
        onConfirm={() => void confirmed()}
      />
    </div>
  );
}

export function ReviewView() {
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [social, setSocial] = useState<SocialOverview | null>(null);

  // Every status at once: the filters and the counters work on the same list.
  const load = useCallback(async () => {
    try {
      const r = await api.get<{ items: ReviewItem[] }>('/api/review');
      setItems(r.items);
    } catch {
      setItems((i) => i ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
    void api.get<SocialOverview>('/api/social').then(setSocial).catch(() => setSocial(null));
  }, [load]);

  // Claude's fixes, new renders and post statuses show up by themselves.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 8000);
    return () => clearInterval(t);
  }, [load]);

  const shown = useMemo(() => applyFilters(items ?? [], filters), [items, filters]);
  const projects = useMemo(() => {
    const seen = new Map<string, string>();
    for (const i of items ?? []) seen.set(i.clip.projectId, i.clip.projectName);
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [items]);

  // Keep a selection inside what the filters show.
  useEffect(() => {
    if (!shown.length) return setSelected(null);
    setSelected((s) => (s && shown.some((i) => i.id === s) ? s : shown[0]!.id));
  }, [shown]);

  const index = shown.findIndex((i) => i.id === selected);
  const item = index >= 0 ? shown[index]! : null;
  const prevId = index > 0 ? shown[index - 1]!.id : null;
  const nextId = index >= 0 && index < shown.length - 1 ? shown[index + 1]!.id : null;
  const prev = prevId ? () => setSelected(prevId) : null;
  const next = nextId ? () => setSelected(nextId) : null;
  const replace = (nextItem: ReviewItem) => setItems((list) => (list ?? []).map((i) => (i.id === nextItem.id ? nextItem : i)));

  // J / K move through the queue, as in a mail client, when not typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input,textarea,select,[contenteditable="true"],[role="dialog"],[role="listbox"] input')) return;
      if (e.key === 'j' && nextId) setSelected(nextId);
      if (e.key === 'k' && prevId) setSelected(prevId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nextId, prevId]);

  usePageCommands([
    { id: 'rv-next', label: 'Próximo clip', icon: ChevronRight, shortcut: 'J', disabled: !next, onSelect: () => next?.() },
    { id: 'rv-prev', label: 'Clip anterior', icon: ChevronLeft, shortcut: 'K', disabled: !prev, onSelect: () => prev?.() },
    { id: 'rv-f-pending', label: 'Mostrar: para revisar', icon: ClipboardCheck, onSelect: () => setFilters({ ...DEFAULT_FILTERS, status: 'pending' }) },
    { id: 'rv-f-fix', label: 'Mostrar: correção pedida', icon: Wrench, onSelect: () => setFilters({ ...DEFAULT_FILTERS, status: 'fix_requested' }) },
    { id: 'rv-f-archived', label: 'Mostrar: arquivados', icon: Archive, onSelect: () => setFilters({ ...DEFAULT_FILTERS, status: 'archived' }) },
    { id: 'rv-f-clear', label: 'Limpar filtros', icon: SearchX, onSelect: () => setFilters(DEFAULT_FILTERS) },
  ]);

  return (
    <div className="space-y-4">
      <PageHeader title="Revisão" description="Clips editados pelo Claude: confira, ajuste os textos, aponte erros e poste." />

      {items === null ? (
        <ReviewSkeleton />
      ) : items.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title="Nada para revisar"
          description="Peça ao Claude (MCP) para editar clips e mandá-los para revisão com submit_for_review."
        />
      ) : (
        <>
          <ReviewStats items={items} status={filters.status} onStatus={(status) => setFilters((f) => ({ ...f, status }))} />
          <div className="grid gap-4 lg:grid-cols-[272px_minmax(0,1fr)]">
            <aside className="space-y-4 max-lg:max-h-[70dvh] max-lg:overflow-y-auto lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:pr-1">
              <ReviewFilters filters={filters} onChange={setFilters} projects={projects} shown={shown.length} total={items.length} />
              {shown.length ? (
                <ReviewQueue items={shown} selected={selected} onSelect={setSelected} />
              ) : (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  <SearchX className="mx-auto mb-2 size-5" />
                  Nenhum clip com esses filtros.
                  <Button variant="link" size="sm" onClick={() => setFilters(DEFAULT_FILTERS)}>
                    Limpar filtros
                  </Button>
                </div>
              )}
            </aside>
            {item ? (
              <Detail item={item} social={social} onItem={replace} onPrev={prev} onNext={next} position={{ index, total: shown.length }} />
            ) : (
              <EmptyState icon={SearchX} title="Nada selecionado" description="Ajuste os filtros para ver clips aqui." />
            )}
          </div>
        </>
      )}
    </div>
  );
}

function ReviewSkeleton() {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[76px] rounded-xl" />
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-[520px] rounded-xl" />
      </div>
    </div>
  );
}
