'use client';

/** One post in a list, and everything about it in a dialog. */
import { useState } from 'react';
import Link from 'next/link';
import { Ban, Clock, Pencil, ExternalLink, Film, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Labelled, Row, Status } from '@/components/glass';
import { lit } from '@/components/glass/light';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { api, describeError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { KIND_LABEL, KIND_TONE, explain, instantOf, kindOf, platformBadge, platformHue, platformName, titleOf, type Post } from './posts';

export function PlatformMark({ platform, className }: { platform: string; className?: string }) {
  return (
    <span style={lit(platformHue(platform))} className={cn('grid size-9 shrink-0 place-items-center rounded-[10px] bg-primary/15 text-[13px] font-semibold text-tint', className)} aria-hidden>
      {platformBadge(platform)}
    </span>
  );
}

const time = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
export const dayAndTime = (d: Date) => `${d.toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' })}, ${time(d)}`;

/** `when`: only the hour where the day is already on screen. */
export function PostRow({ post, onChanged, when = 'full' }: { post: Post; onChanged: () => void; when?: 'full' | 'time' }) {
  const [open, setOpen] = useState(false);
  const kind = kindOf(post);
  const at = instantOf(post);
  return (
    <>
      <Row
        onClick={() => setOpen(true)}
        lead={<PlatformMark platform={post.platform} />}
        title={titleOf(post)}
        detail={<Status tone={KIND_TONE[kind]}><span className="max-sm:hidden">{platformName(post.platform)} · </span>{KIND_LABEL[kind]}</Status>}
        trail={at && <span className="shrink-0 text-[13px] tabular-nums text-foreground/55">{when === 'time' ? time(at) : dayAndTime(at)}</span>}
      />
      <PostDialog post={post} open={open} onOpenChange={setOpen} onChanged={onChanged} />
    </>
  );
}

export function PostDialog({ post, open, onOpenChange, onChanged }: { post: Post; open: boolean; onOpenChange: (open: boolean) => void; onChanged: () => void }) {
  const [asking, setAsking] = useState<'cancel' | 'retry' | null>(null);
  const [when, setWhen] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const kind = kindOf(post);
  const at = instantOf(post);
  const note = explain(post);
  const name = platformName(post.platform);

  const change = async (action: 'cancel' | 'retry', scheduleAt?: string) => {
    setBusy(true);
    try {
      await api.patch(`/api/social/posts/${post.id}`, { action, ...(scheduleAt ? { scheduleAt } : {}) });
      toast.success(action === 'cancel' ? 'Post cancelado' : scheduleAt ? 'Agendado de novo' : 'Postando de novo');
      setAsking(null);
      onOpenChange(false);
      onChanged();
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => { if (!o) setEditing(false); onOpenChange(o); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{editing ? `Mudar o post no ${name}` : `Post no ${name}`}</DialogTitle></DialogHeader>
          {editing ? <EditPost post={post} onDone={(saved) => { setEditing(false); if (saved) { onOpenChange(false); onChanged(); } }} /> : <>
          <div className="well space-y-2 p-[18px]">
            <Status tone={KIND_TONE[kind]}>{KIND_LABEL[kind]}</Status>
            <p className="text-[17px] font-medium leading-[23px]">{titleOf(post)}</p>
            {at && <p className="text-[15px] text-muted-foreground first-letter:uppercase">{dayAndTime(at)}</p>}
            {post.accountName && <p className="text-[13px] text-foreground/55">{post.accountName}</p>}
            {note && <p className={cn('text-[15px] leading-[21px]', kind === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>{note}</p>}
          </div>
          {post.caption?.trim() && <p className="well max-h-48 overflow-y-auto whitespace-pre-wrap p-[18px] text-[15px] leading-[21px] text-muted-foreground">{post.caption}</p>}
          <div className="grid gap-2.5">
            {post.url && <Button asChild size="lg"><a href={post.url} target="_blank" rel="noreferrer"><ExternalLink /> Abrir no {name}</a></Button>}
            {(kind === 'failed' || kind === 'cancelled') && (
              <>
                <Button size="lg" onClick={() => setAsking('retry')}><RotateCcw /> Postar agora</Button>
                <div className="flex gap-2">
                  <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="Outro horário" />
                  <Button variant="outline" disabled={!when || busy} onClick={() => void change('retry', new Date(when).toISOString())}><Clock /> Agendar</Button>
                </div>
              </>
            )}
            {post.clipId && <Button asChild size="lg" variant="outline"><Link href={`/clips/${post.clipId}`}><Film /> Ver o clipe</Link></Button>}
            {kind === 'scheduled' && <Button size="lg" variant="outline" onClick={() => setEditing(true)}><Pencil /> Mudar texto ou horário</Button>}
            {kind === 'scheduled' && <Button size="lg" variant="destructive" onClick={() => setAsking('cancel')}><Ban /> Cancelar este post</Button>}
          </div>
          </>}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(o) => !o && setAsking(null)}
        title={asking === 'cancel' ? 'Cancelar este post?' : 'Postar agora?'}
        description={asking === 'cancel' ? `Ele não sai no ${name}. Você pode agendar o clipe de novo depois.` : `Tentar de novo posta no ${name} na hora, não no horário antigo.`}
        confirmLabel={asking === 'cancel' ? 'Cancelar post' : 'Postar agora'}
        cancelLabel="Voltar"
        destructive={asking === 'cancel'}
        loading={busy}
        onConfirm={() => asking && void change(asking)}
      />
    </>
  );
}

/** What an input of type datetime-local takes: the owner's own clock. */
const localValue = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** The words and the time of a post that has not gone out. */
function EditPost({ post, onDone }: { post: Post; onDone: (saved: boolean) => void }) {
  const before = post.scheduledAt ? localValue(new Date(post.scheduledAt)) : '';
  const [title, setTitle] = useState(post.title);
  const [caption, setCaption] = useState(post.caption ?? '');
  const [tags, setTags] = useState((post.hashtags ?? []).map((h) => `#${h}`).join(' '));
  const [when, setWhen] = useState(before);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const hashtags = [...new Set(tags.split(/[\s,]+/).map((t) => t.replace(/^#+/, '')).filter(Boolean))].slice(0, 30);
      await api.patch(`/api/social/posts/${post.id}`, { action: 'edit', title, caption, hashtags, ...(when && when !== before ? { scheduleAt: new Date(when).toISOString() } : {}) });
      toast.success('Post mudado');
      onDone(true);
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Labelled label="Título" htmlFor="post-title"><Input id="post-title" value={title} maxLength={post.platform === 'youtube' ? 100 : 300} onChange={(e) => setTitle(e.target.value)} /></Labelled>
      <Labelled label="Legenda" htmlFor="post-caption"><Textarea id="post-caption" rows={5} value={caption} maxLength={post.platform === 'youtube' ? 5000 : 2200} onChange={(e) => setCaption(e.target.value)} /></Labelled>
      <Labelled label="Hashtags" htmlFor="post-tags"><Input id="post-tags" value={tags} onChange={(e) => setTags(e.target.value)} /></Labelled>
      <Labelled label="Quando sai" htmlFor="post-when"><Input id="post-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Labelled>
      <div className="flex gap-2.5">
        <Button type="button" size="lg" variant="outline" className="flex-1" onClick={() => onDone(false)}>Voltar</Button>
        <Button type="submit" size="lg" className="flex-1" disabled={busy || !when || (post.platform === 'youtube' && !title.trim())}>Salvar</Button>
      </div>
    </form>
  );
}
