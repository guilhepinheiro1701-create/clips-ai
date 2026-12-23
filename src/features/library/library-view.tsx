'use client';

/**
 * Biblioteca: footage, pictures and sounds kept on the server, to use in any
 * clip. They come from a file, a link or a search on YouTube.
 */
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AudioLines, Check, Image as ImageIcon, Library, Link2, Plus, Search, Trash2, TriangleAlert, Upload, Video, WandSparkles } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { PageHeader } from '@/components/common/page-header';
import { SearchField } from '@/components/common/search-field';
import { Gem, Labelled, Segments, Setting, Status } from '@/components/glass';
import { Meter } from '@/components/glass/charts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useMediaLibrary, type MediaDto } from '@/features/editor/use-media-library';
import { api, describeError } from '@/lib/client/api';
import { cn, formatBytes, formatDuration } from '@/lib/utils';
import { compact, count } from '@/lib/words';

type Kind = 'all' | 'video' | 'image' | 'audio';
const ICON = { video: Video, image: ImageIcon, audio: AudioLines } as const;
const NAME: Record<string, string> = { video: 'Vídeo', image: 'Imagem', audio: 'Áudio' };
const iconOf = (m: MediaDto) => ICON[m.kind as keyof typeof ICON] ?? Library;

export function LibraryView() {
  const { items, loaded, upload, remove, reload } = useMediaLibrary();
  const [kind, setKind] = useState<Kind>('all');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState<'link' | 'search' | null>(null);
  const [open, setOpen] = useState<MediaDto | null>(null);
  const [sending, setSending] = useState<Record<string, number>>({});
  const [over, setOver] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const send = async (files: File[]) => {
    for (const f of files) {
      const id = `${f.name}-${f.size}`;
      setSending((s) => ({ ...s, [id]: 0 }));
      try {
        await upload(f, (at) => setSending((s) => ({ ...s, [id]: at })));
      } catch (err) {
        toast.error(`${f.name}: ${describeError(err).message}`);
      } finally {
        setSending(({ [id]: _, ...rest }) => rest);
      }
    }
  };
  const shown = items.filter((m) => (kind === 'all' || m.kind === kind) && `${m.name} ${m.note ?? ''} ${m.tags.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div
      className={cn('min-h-[70dvh] space-y-6 rounded-2xl transition-shadow', over && 'shadow-[0_0_0_2px_oklch(0.74_0.15_var(--hue))]')}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void send([...e.dataTransfer.files]); }}
    >
      <PageHeader
        title="Biblioteca" description={items.length ? count(items.length, 'arquivo') : undefined}
        actions={
          <>
            <Button onClick={() => file.current?.click()}><Upload /> Enviar arquivo</Button>
            <Button variant="outline" onClick={() => setAdding('link')}><Link2 /> Link</Button>
            <Button variant="outline" onClick={() => setAdding('search')}><Search /> YouTube</Button>
            <input ref={file} type="file" multiple hidden accept="video/*,image/*,audio/*" onChange={(e) => { void send([...(e.target.files ?? [])]); e.target.value = ''; }} />
          </>
        }
      />
      {Object.entries(sending).length > 0 && (
        <div className="glass space-y-4 p-5">
          {Object.entries(sending).map(([id, at]) => (
            <div key={id} className="space-y-2"><p className="flex justify-between gap-4 text-[15px]"><span className="truncate">{id.replace(/-\d+$/, '')}</span><span className="tabular-nums text-muted-foreground">{Math.round(at * 100)}%</span></p><Meter value={at} /></div>
          ))}
        </div>
      )}
      {loaded && items.length === 0 ? (
        <EmptyState icon={Library} title="Nada aqui ainda" description="Vídeos, fotos e sons guardados aqui entram em qualquer clipe, por você ou pelo Claude. Solte arquivos nesta página para enviar." />
      ) : (
        <>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <Segments label="Tipo" value={kind} onChange={setKind} options={[{ value: 'all', label: 'Tudo' }, { value: 'video', label: 'Vídeos' }, { value: 'image', label: 'Imagens' }, { value: 'audio', label: 'Áudios' }]} />
            <SearchField value={q} onChange={setQ} placeholder="Buscar na biblioteca" className="flex-1" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {shown.map((m) => (
              <button key={m.id} type="button" onClick={() => setOpen(m)} className="glass-link flex min-w-0 items-center gap-3.5 p-3.5 text-left">
                {m.kind === 'image' && m.url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- the server's own storage
                  <img src={m.url} alt="" loading="lazy" className="size-14 shrink-0 rounded-lg object-cover" />
                ) : <Gem icon={iconOf(m)} size={56} />}
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="line-clamp-2 text-[15px] font-medium leading-5 [overflow-wrap:anywhere]">{m.name}</span>
                  {m.status === 'failed' ? <Status tone="bad">Não deu certo</Status> : m.status !== 'ready' ? <Status tone="working">Chegando no servidor</Status> : (
                    <span className="block text-[13px] text-foreground/55">{[m.durationSec ? formatDuration(m.durationSec) : NAME[m.kind], m.sizeBytes ? formatBytes(m.sizeBytes) : null].filter(Boolean).join(' · ')}</span>
                  )}
                </span>
              </button>
            ))}
          </div>
          {loaded && shown.length === 0 && <p className="py-14 text-center text-[15px] text-muted-foreground">Nada combina com a busca.</p>}
        </>
      )}
      <LinkDialog open={adding === 'link'} onClose={() => setAdding(null)} onDone={reload} />
      <FindDialog open={adding === 'search'} onClose={() => setAdding(null)} onDone={reload} />
      {open && <ItemDialog key={open.id} item={items.find((m) => m.id === open.id) ?? open} onClose={() => setOpen(null)} onRemove={remove} onChanged={reload} />}
    </div>
  );
}

function ItemDialog({ item: m, onClose, onRemove, onChanged }: { item: MediaDto; onClose: () => void; onRemove: (id: string) => Promise<void>; onChanged: () => Promise<void> }) {
  const router = useRouter();
  const [name, setName] = useState(m.name);
  const [note, setNote] = useState(m.note ?? '');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{NAME[m.kind] ?? 'Arquivo'}</DialogTitle>
            <DialogDescription>{[m.width && m.height ? `${m.width}×${m.height}` : null, m.durationSec ? formatDuration(m.durationSec) : null, m.sizeBytes ? formatBytes(m.sizeBytes) : null].filter(Boolean).join(' · ') || 'Ainda chegando'}</DialogDescription>
          </DialogHeader>
          {m.url && m.kind === 'video' && <video src={m.url} controls playsInline className="max-h-[45dvh] w-full rounded-xl bg-black" />}
          {/* eslint-disable-next-line @next/next/no-img-element -- the server's own storage */}
          {m.url && m.kind === 'image' && <img src={m.url} alt={m.name} className="max-h-[45dvh] w-full rounded-xl object-contain" />}
          {m.url && m.kind === 'audio' && <audio src={m.url} controls className="w-full" />}
          {m.status === 'failed' && <p className="well flex gap-2.5 p-4 text-[15px] leading-[21px] text-destructive"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{m.error ?? 'O arquivo não chegou.'}</p>}
          <Labelled label="Nome" htmlFor="media-name"><Input id="media-name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} /></Labelled>
          <Labelled label="Para que serve" htmlFor="media-note" hint="O Claude lê isto para saber quando usar."><Textarea id="media-note" value={note} rows={2} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></Labelled>
          <div className="grid gap-2.5">
            {(name !== m.name || note !== (m.note ?? '')) && <Button size="lg" disabled={busy || !name.trim()} onClick={() => void run(async () => { await api.patch(`/api/media/${m.id}`, { name, note }); await onChanged(); toast.success('Salvo'); })}><Check /> Salvar</Button>}
            {m.kind === 'video' && m.status === 'ready' && <Button size="lg" variant="outline" disabled={busy} onClick={() => void run(async () => router.push(`/projects/${(await api.post<{ projectId: string }>(`/api/media/${m.id}/project`, {})).projectId}`))}><WandSparkles /> Criar um projeto com ele</Button>}
            <Button size="lg" variant="destructive" disabled={busy} onClick={() => setAsking(true)}><Trash2 /> Apagar</Button>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={asking} onOpenChange={setAsking} destructive loading={busy} title="Apagar da biblioteca?" description="Clipes que usam este arquivo ficam sem ele no próximo render." confirmLabel="Apagar" onConfirm={() => void run(async () => { await onRemove(m.id); onClose(); })} />
    </>
  );
}

function LinkDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => Promise<void> }) {
  const [url, setUrl] = useState('');
  const [audioOnly, setAudioOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      await api.post('/api/media', { url: url.trim(), audioOnly });
      toast.success('Baixando no servidor');
      setUrl('');
      onClose();
      await onDone();
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Adicionar por link</DialogTitle><DialogDescription>YouTube, TikTok, Instagram ou o endereço de um arquivo.</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} type="url" placeholder="https://" aria-label="Link" autoFocus />
          <Setting title="Só o áudio" detail="Para músicas e efeitos sonoros"><Switch checked={audioOnly} onCheckedChange={setAudioOnly} aria-label="Só o áudio" /></Setting>
          <Button type="submit" size="lg" className="w-full" disabled={!url.trim()} loading={busy}><Plus /> Adicionar</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface Found { title: string; url: string; channel: string; durationSec: number; views: number | null }

function FindDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => Promise<void> }) {
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Found[] | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const find = async () => {
    setBusy(true);
    try {
      setFound((await api.get<{ videos: Found[] }>(`/api/media/search?q=${encodeURIComponent(words.trim())}`)).videos);
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setBusy(false);
    }
  };
  const add = async (v: Found) => {
    setAdded((s) => new Set(s).add(v.url));
    try {
      await api.post('/api/media', { url: v.url, name: v.title.slice(0, 160) });
      toast.success('Baixando no servidor');
      await onDone();
    } catch (err) {
      setAdded((s) => new Set([...s].filter((u) => u !== v.url)));
      toast.error(describeError(err).message);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Buscar no YouTube</DialogTitle></DialogHeader>
        <form className="flex gap-2.5" onSubmit={(e) => { e.preventDefault(); void find(); }}>
          <Input value={words} onChange={(e) => setWords(e.target.value)} placeholder="Neymar melhores lances" aria-label="O que procurar" autoFocus />
          <Button type="submit" loading={busy} disabled={words.trim().length < 2}>Buscar</Button>
        </form>
        {found?.length === 0 && <p className="py-8 text-center text-[15px] text-muted-foreground">Nada encontrado.</p>}
        <ul className="-mx-1 max-h-[52dvh] overflow-y-auto">
          {found?.map((v) => (
            <li key={v.url} className="flex items-center gap-3 rounded-xl px-2 py-2.5">
              <div className="min-w-0 flex-1">
                <a href={v.url} target="_blank" rel="noreferrer" className="line-clamp-2 text-[15px] font-medium leading-[21px] hover:text-tint">{v.title}</a>
                <p className="truncate text-[13px] text-foreground/55">{[v.channel, formatDuration(v.durationSec), v.views ? `${compact(v.views)} views` : null].filter(Boolean).join(' · ')}</p>
              </div>
              <Button size="icon" variant="secondary" disabled={added.has(v.url)} aria-label={added.has(v.url) ? 'Adicionado' : `Adicionar ${v.title}`} onClick={() => void add(v)}>{added.has(v.url) ? <Check /> : <Plus />}</Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
