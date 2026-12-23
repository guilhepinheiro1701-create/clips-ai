'use client';

/**
 * One clip on the reviewer's desk: the video on the left, and beside it the
 * decision, the owner's notes, the text for each network and the posts.
 *
 * Posting happens only from the buttons here, each behind a confirmation.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  Archive, ArchiveRestore, Ban, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, Copy, ExternalLink, MessageSquarePlus, Pencil, Plus, RotateCcw, Save, Send, Trash2, TriangleAlert, Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Chip, Labelled, Panel, Pip, Ring, Segments, Status } from '@/components/glass';
import { usePageCommands } from '@/components/layout/page-commands';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input, Textarea } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Hint } from '@/components/ui/tooltip';
import { dayAndTime, PlatformMark } from '@/features/post/post-row';
import { explain, KIND_LABEL, KIND_TONE, kindOf, parseTags, TT_PRIVACY, YT_CATEGORIES } from '@/features/post/posts';
import { ScoreRing } from '@/features/projects/score-ring';
import type { SocialOverview } from '@/features/settings/social';
import { api, describeError } from '@/lib/client/api';
import { signedUrl } from '@/lib/client/media';
import { cn } from '@/lib/utils';
import { count, kindLabel } from '@/lib/words';
import { carry, checks, ComposeTextarea, HandleDirectory, HashtagInput, limitOf, PostPreview, finalText, type Draft, type HandleRow } from './compose';
import { QuickResponses } from './quick-responses';
import { labelSuggestions } from './quick-text';
import { LABEL, PLATFORMS, SHORT_LABEL, STATUS_LABEL, STATUS_TONE, clock, isLive, openNotesOf, type Platform, type PlatformText, type ReviewItem } from './types';

const tagsText = (tags: string[] = []) => tags.map((t) => `#${t}`).join(' ');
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

export function Detail({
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

  const requestFix = () => void run(() => api.post<{ item: ReviewItem }>(`/api/review/${item.id}/fix`), 'Ajuste pedido ao Claude');

  const addNote = async () => {
    if (!note.trim()) return;
    const atSec = atTime && video.current ? Math.round(video.current.currentTime * 10) / 10 : null;
    const ok = await run(() => api.post<{ item: ReviewItem }>(`/api/review/${item.id}/notes`, { text: note, atSec }));
    if (ok) setNote('');
  };

  /** A quick response, at the video's current time when that is on. */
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
  const applySuggestion = (s: (typeof suggestions)[number]) => {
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
      label: 'Aprovar, o Claude agenda',
      icon: Check,
      disabled: busy || !canPost || openNotes.length > 0 || item.status === 'approved' || !allLeft.length,
      onSelect: askApprove,
    },
    { id: 'rv-fix', label: 'Pedir ajuste ao Claude', icon: Wrench, disabled: busy || !openNotes.length || item.status === 'fix_requested', onSelect: requestFix },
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

  const fixFirst = openNotes.length > 0 && item.status !== 'fix_requested';
  const state =
    item.status === 'fix_requested' ? `O Claude está ajustando ${count(openNotes.length, 'nota')}. Postar fica para depois.`
    : item.status === 'approved' ? 'Aprovado. O Claude escolhe o horário nas redes que faltam.'
    : !item.render?.ready ? 'Dá para postar quando o render terminar.'
    : null;

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(280px,380px)_minmax(0,1fr)] xl:gap-8">
      <div className="space-y-4 lg:sticky lg:top-6">
        <div className="glass relative overflow-hidden p-2">
          {src ? (
            <video ref={video} key={src} src={src} controls playsInline onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} className="mx-auto max-h-[calc(100dvh-13rem)] min-h-64 w-full rounded-xl bg-black" aria-label="Clipe editado" />
          ) : (
            <NoVideo render={item.render} />
          )}
        </div>
        {/* The notes on the clip's own timeline: one click jumps to it. */}
        {item.notes.some((n) => n.atSec !== null) && (
          <div className="relative mx-2 h-6" aria-label="Notas na linha do tempo">
            <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-foreground/[0.12]" />
            <div className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-primary" style={{ width: `${Math.min(100, (now / duration) * 100)}%` }} />
            {item.notes.filter((n) => n.atSec !== null).map((n) => (
              <Hint key={n.id} label={`${clock(n.atSec!)}, ${n.text}`}>
                <button
                  type="button" onClick={() => seek(n.atSec!)} aria-label={`Ir para a nota em ${clock(n.atSec!)}`}
                  className={cn('absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-[3px] ring-background transition-transform hover:scale-125', n.status === 'open' ? 'bg-warning' : 'bg-success')}
                  style={{ left: `${Math.min(100, (n.atSec! / duration) * 100)}%` }}
                />
              </Hint>
            ))}
          </div>
        )}
        <div className="flex items-center justify-center gap-3">
          <Hint label={<>Anterior <Kbd>K</Kbd></>}><Button size="icon" variant="outline" onClick={onPrev ?? undefined} disabled={!onPrev} aria-label="Clipe anterior"><ChevronLeft /></Button></Hint>
          <span className="min-w-20 text-center text-[13px] tabular-nums text-muted-foreground">{position.index + 1} de {position.total}</span>
          <Hint label={<>Próximo <Kbd>J</Kbd></>}><Button size="icon" variant="outline" onClick={onNext ?? undefined} disabled={!onNext} aria-label="Próximo clipe"><ChevronRight /></Button></Hint>
        </div>
      </div>

      <div className="min-w-0 space-y-7">
        <header className="space-y-5">
          <div className="flex items-start gap-4 pl-1.5">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Status tone={STATUS_TONE[item.status]}>{STATUS_LABEL[item.status]}</Status>
              <h2 className="text-[26px] font-semibold leading-8 tracking-[-0.028em] [overflow-wrap:anywhere]">{item.clip.title || 'Clipe sem título'}</h2>
              <p className="text-[15px] leading-[21px] text-muted-foreground">
                {item.clip.momentKind && `${kindLabel(item.clip.momentKind)} · `}{clock(item.clip.durationSec)} · <Link href={`/projects/${item.clip.projectId}`} className="hover:text-foreground">{item.clip.projectName}</Link>
              </p>
            </div>
            {item.clip.score !== null && <ScoreRing score={item.clip.score} size={56} strokeWidth={5} className="mt-1" />}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {fixFirst ? (
              <Hint label={<>Manda as notas abertas para o Claude <Kbd>C</Kbd></>}><Button size="lg" className="flex-1 basis-56" onClick={requestFix} disabled={!canFix}><Wrench /> Pedir ajuste, {count(openNotes.length, 'nota')}</Button></Hint>
            ) : (
              <Hint label={<>Posta nas redes conectadas que faltam <Kbd>P</Kbd></>}><Button size="lg" className="flex-1 basis-56" onClick={() => askPost(allLeft, true)} disabled={!canPostAll}><Send /> {allLeft.length ? `Postar em ${count(allLeft.length, 'rede')}` : 'Já está em todas'}</Button></Hint>
            )}
            <Hint label={<>Sem postar agora: o Claude escolhe o horário <Kbd>A</Kbd></>}><Button size="lg" variant="outline" className="flex-1 basis-36" onClick={askApprove} disabled={!canApprove}><Check /> {item.status === 'approved' ? 'Aprovado' : 'Aprovar'}</Button></Hint>
            <div className="flex gap-2.5">
              <Hint label="Abrir no editor"><Button asChild size="icon" variant="outline" className="size-14" aria-label="Abrir no editor"><Link href={`/clips/${item.clip.id}`}><Pencil /></Link></Button></Hint>
              <Hint label={<>{item.status === 'archived' ? 'Volta para a fila' : 'Tira da fila'} <Kbd>E</Kbd></>}>
                <Button size="icon" variant="outline" className="size-14" onClick={() => void toggleArchive()} disabled={busy} aria-label={item.status === 'archived' ? 'Reabrir' : 'Arquivar'}>{item.status === 'archived' ? <ArchiveRestore /> : <Archive />}</Button>
              </Hint>
            </div>
          </div>
          {state && <p className="px-1.5 text-[15px] text-muted-foreground">{state}</p>}
          {item.message && (
            <div className="glass flex gap-3.5 p-[18px]">
              <Pip size={34} className="mt-0.5" />
              <p className="min-w-0 whitespace-pre-wrap text-[15px] leading-[22px] [overflow-wrap:anywhere]">{item.message}</p>
            </div>
          )}
        </header>

        <Panel title="O que ajustar" trailing={openNotes.length > 0 && <Status tone="warn">{count(openNotes.length, 'aberta')}</Status>} className="space-y-4">
          <QuickResponses busy={busy} onPick={addQuickNote} />
          <div className="well focus-within:ring-2 focus-within:ring-ring/70">
            <Textarea
              ref={noteBox} value={note} rows={2} maxLength={2000} placeholder="O rosto sai do quadro aqui" className="min-h-[72px] resize-none bg-transparent hover:bg-transparent focus-visible:ring-0"
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void addNote();
                }
              }}
            />
            <div className="flex items-center justify-between gap-2 p-2">
              <Chip on={atTime} onClick={() => setAtTime((v) => !v)} className="tabular-nums"><Clock /> {atTime ? `Em ${clock(now)}` : 'No clipe todo'}</Chip>
              <Hint label={<>Ctrl+Enter, e <Kbd>N</Kbd> começa uma nota</>}><Button size="icon" onClick={() => void addNote()} disabled={busy || !note.trim()} aria-label="Adicionar nota"><Plus /></Button></Hint>
            </div>
          </div>
          {item.notes.length > 0 && (
            <ul>
              <AnimatePresence initial={false}>
                {item.notes.map((n) => {
                  const done = n.status === 'resolved';
                  return (
                    <motion.li key={n.id} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ type: 'spring', bounce: 0, duration: 0.35 }} className="overflow-hidden">
                      <div className="flex items-start gap-3 py-2">
                        {n.atSec !== null ? (
                          <button type="button" onClick={() => seek(n.atSec!)} aria-label={`Ir para ${clock(n.atSec)}`} className="press mt-px min-w-14 rounded-full bg-foreground/10 px-2.5 py-1 text-[13px] tabular-nums hover:bg-foreground/15">{clock(n.atSec)}</button>
                        ) : (
                          <span className="mt-px min-w-14 rounded-full bg-foreground/[0.06] px-2.5 py-1 text-center text-[13px] text-muted-foreground">Todo</span>
                        )}
                        <div className="min-w-0 flex-1 pt-0.5">
                          <p className={cn('text-[15px] leading-[22px] [overflow-wrap:anywhere]', done && 'text-foreground/50 line-through')}>{n.text}</p>
                          {n.resolution && <p className="mt-0.5 text-[13px] leading-[18px] text-success">{n.resolution}</p>}
                        </div>
                        {done ? <Check className="m-2 size-4 shrink-0 text-success" aria-label="Resolvida" /> : (
                          <Button size="icon-sm" variant="ghost" className="-mt-0.5 text-foreground/50" aria-label="Apagar nota" disabled={busy} onClick={() => void run(() => api.delete<{ item: ReviewItem }>(`/api/review/${item.id}/notes/${n.id}`))}><Trash2 /></Button>
                        )}
                      </div>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          )}
        </Panel>

        <Panel
          title="Texto de cada rede" className="space-y-4"
          trailing={dirty && (
            <>
              <Button size="sm" variant="ghost" onClick={discard} disabled={busy}><RotateCcw /> Descartar</Button>
              <Button size="sm" onClick={() => void save()} disabled={busy}><Save /> Salvar</Button>
            </>
          )}
        >
          <Segments
            label="Rede" value={tab} onChange={setTab}
            options={PLATFORMS.map((p) => ({ value: p, label: <span className="inline-flex items-center gap-1.5">{SHORT_LABEL[p]}{tabHasError(p) && <span className="size-1.5 rounded-full bg-destructive" aria-label="com erro" />}</span> }))}
          />
          {tab === 'youtube' && (
            <Labelled label={<Counted name="Título" used={d.title.length} limit={100} />} htmlFor="rv-title"><Input id="rv-title" value={d.title} maxLength={100} onChange={(e) => edit(tab, { title: e.target.value })} /></Labelled>
          )}
          <Labelled label={<Counted name={tab === 'youtube' ? 'Descrição' : 'Legenda'} used={used} limit={limitOf(tab)} />} htmlFor="rv-caption" hint={`Digite # ou @ para ver sugestões do ${SHORT_LABEL[tab]}.`}>
            <ComposeTextarea key={tab} id="rv-caption" platform={tab} value={d.caption} onChange={(v) => edit(tab, { caption: v })} />
          </Labelled>
          <Labelled label="Hashtags" htmlFor="rv-tags"><HashtagInput key={tab} id="rv-tags" platform={tab} value={parseTags(d.tags)} onChange={(v) => edit(tab, { tags: tagsText(v) })} /></Labelled>
          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-2">{suggestions.map((s) => <Chip key={s.id} title={s.hint} onClick={() => applySuggestion(s)}><Plus /> {s.label}</Chip>)}</div>
          )}
          {problems.length > 0 && (
            <ul className="space-y-1.5 px-1">
              {problems.map((c) => <li key={c.text} className={cn('flex items-start gap-2 text-[13px] leading-[18px]', c.level === 'error' ? 'text-destructive' : 'text-warning')}><TriangleAlert className="mt-px size-4 shrink-0" /> {c.text}</li>)}
            </ul>
          )}
          {tab === 'youtube' && (
            <div className="grid grid-cols-2 gap-3">
              <Select value={d.privacy ?? 'public'} onValueChange={(v) => edit(tab, { privacy: v })}>
                <SelectTrigger aria-label="Visibilidade no YouTube"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="public">Público</SelectItem>
                  <SelectItem value="unlisted">Não listado</SelectItem>
                  <SelectItem value="private">Privado</SelectItem>
                </SelectContent>
              </Select>
              <Select value={d.categoryId ?? '20'} onValueChange={(v) => edit(tab, { categoryId: v })}>
                <SelectTrigger aria-label="Categoria no YouTube"><SelectValue /></SelectTrigger>
                <SelectContent>{YT_CATEGORIES.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {tab === 'tiktok' && (
            <Labelled label="Quem pode ver" hint={d.privacy ? undefined : <span className="text-destructive">O TikTok pede esta escolha antes de postar.</span>}>
              <Select value={d.privacy ?? ''} onValueChange={(v) => edit(tab, { privacy: v || null })}>
                <SelectTrigger ref={tiktokSelect} aria-label="Quem pode ver no TikTok" className={cn(!d.privacy && 'ring-2 ring-destructive/60')}><SelectValue placeholder="Escolha" /></SelectTrigger>
                <SelectContent>{(tiktokOptions ?? []).map((o) => <SelectItem key={o} value={o}>{TT_PRIVACY[o] ?? o}</SelectItem>)}</SelectContent>
              </Select>
            </Labelled>
          )}
          <div className="space-y-1">
            <Hint label="Cada @ vira o @ do mesmo canal na outra rede"><Button variant="secondary" onClick={copyToOthers}><Copy /> Usar nas outras redes</Button></Hint>
          </div>
          <Fold title={`Prévia no ${SHORT_LABEL[tab]}`}><PostPreview platform={tab} draft={draftOf(tab)} account={accounts.find((a) => a.platform === tab) ?? null} /></Fold>
          <Fold title="Canais e seus @"><HandleDirectory rows={directory} onChanged={loadDirectory} /></Fold>
        </Panel>

        <Panel title="Redes" className="p-2.5">
          {PLATFORMS.map((p) => {
            const post = item.posts[p];
            const said = post && { ...post, platform: p };
            const kind = said && kindOf(said);
            const why = said && explain(said);
            const again = kind === 'failed' || kind === 'cancelled';
            return (
              <div key={p} className="flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-xl px-3 py-2.5">
                <PlatformMark platform={p} />
                <div className="min-w-0 flex-1 basis-40">
                  <p className="text-[15px] font-medium leading-[21px]">{LABEL[p]}</p>
                  {kind ? (
                    <Status tone={KIND_TONE[kind]}>{KIND_LABEL[kind]}{kind === 'scheduled' && post?.scheduledAt ? `, ${dayAndTime(new Date(post.scheduledAt))}` : ''}</Status>
                  ) : (
                    <p className="text-[13px] leading-[18px] text-muted-foreground">{connected(p) ? 'Ainda não postado' : 'Sem conta conectada'}</p>
                  )}
                </div>
                {post?.url && <Button asChild size="sm" variant="ghost"><a href={post.url} target="_blank" rel="noreferrer">Abrir <ExternalLink /></a></Button>}
                {kind === 'scheduled' && <Button size="sm" variant="ghost" onClick={() => void changePost(post!.id, 'cancel')} disabled={busy}><Ban /> Cancelar</Button>}
                {again && connected(p) && <Button size="sm" variant="secondary" onClick={() => void changePost(post!.id, 'retry')} disabled={busy || !canPost}><RotateCcw /> Tentar de novo</Button>}
                {!connected(p) ? (
                  <Button asChild size="sm" variant="ghost"><Link href="/settings#social">Conectar</Link></Button>
                ) : (
                  !live(p) && !again && <Button size="sm" variant="secondary" onClick={() => askPost([p])} disabled={busy || !canPost}><Send /> Postar</Button>
                )}
                {why && <p className={cn('w-full pl-[50px] text-[13px] leading-[18px]', kind === 'failed' ? 'text-destructive' : 'text-foreground/55')}>{why}</p>}
              </div>
            );
          })}
        </Panel>
      </div>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm?.kind === 'approve' ? 'Aprovar sem postar agora?' : `Postar em ${confirm?.platforms.map((p) => SHORT_LABEL[p]).join(', ')}?`}
        description={
          confirm?.kind === 'approve'
            ? `O Claude escolhe o horário e agenda em ${confirm.platforms.map((p) => SHORT_LABEL[p]).join(', ')} com os textos desta tela.`
            : 'O clipe vai ao ar agora, com os textos desta tela. Cada vídeo sai uma vez por rede.'
        }
        confirmLabel={confirm?.kind === 'approve' ? 'Aprovar' : 'Postar'}
        loading={busy}
        onConfirm={() => void confirmed()}
      />
    </div>
  );
}

function Counted({ name, used, limit }: { name: string; used: number; limit: number }) {
  return (
    <span className="flex justify-between gap-3">
      {name} <span className={cn('font-normal tabular-nums', used > limit ? 'text-destructive' : used > limit * 0.9 ? 'text-warning' : 'text-foreground/45')}>{used.toLocaleString('pt-BR')}/{limit.toLocaleString('pt-BR')}</span>
    </span>
  );
}

function Fold({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Collapsible className="well">
      <CollapsibleTrigger className="group flex min-h-12 w-full items-center justify-between rounded-xl px-4 text-left text-[15px] font-medium hover:bg-foreground/[0.04]">
        {title} <ChevronDown className="size-[18px] text-foreground/50 transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent><div className="p-3 pt-1">{children}</div></CollapsibleContent>
    </Collapsible>
  );
}

/** Where the video will be: how its render is going, or why there is none. */
function NoVideo({ render }: { render: ReviewItem['render'] }) {
  const broken = render?.status === 'FAILED' || (render?.status === 'COMPLETED' && !render.ready);
  return (
    <div className="flex aspect-[9/16] max-h-[calc(100dvh-13rem)] w-full flex-col items-center justify-center gap-4 rounded-xl bg-black/40 p-7 text-center text-[15px] text-muted-foreground">
      {broken ? <TriangleAlert className="size-8 text-destructive" /> : render ? <Ring value={render.progress / 100} size={92} width={7}><span className="text-[17px]">{Math.round(render.progress)}%</span></Ring> : <Pip size={84} />}
      <p>
        {render?.status === 'FAILED' ? `O render falhou${render.errorMessage ? `: ${render.errorMessage}` : '.'}`
          : render?.status === 'COMPLETED' ? (render.ready ? 'Abrindo o vídeo' : 'O arquivo do render sumiu. Renderize de novo no editor.')
          : render ? 'Renderizando' : 'Ainda não renderizado'}
      </p>
    </div>
  );
}
