'use client';

/**
 * Postar: pick a rendered clip, write its text, choose the networks, post it
 * now or at a set time, and follow every post.
 *
 * The server refuses a second post of the same video on one network (the
 * championship rule); this page also locks the networks a clip already went
 * to. Accounts and developer apps are set up in Ajustes, Redes sociais.
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarClock, Film, Play, Replace, Send, Star } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { PageHeader } from '@/components/common/page-header';
import { SearchField } from '@/components/common/search-field';
import { Labelled, Panel, Poster, Segments, Setting, Status } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import type { SocialAccountView, SocialOverview } from '@/features/settings/social';
import { api, describeError } from '@/lib/client/api';
import { localFileUrl, signedUrl } from '@/lib/client/media';
import { cn, formatDuration } from '@/lib/utils';
import { count } from '@/lib/words';
import type { ClipDto } from '@/services/clips';
import { ModeChip } from './modes';
import { PlatformMark, PostRow, dayAndTime } from './post-row';
import { KIND_LABEL, KIND_TONE, TT_PRIVACY, YT_CATEGORIES, instantOf, isOn, kindOf, parseTags, platformName, usePosts, type Post } from './posts';
import { TIKTOK_PUBLIC } from '@/lib/autopost';

type Platform = 'youtube' | 'tiktok' | 'instagram' | 'facebook';
const PLATFORMS: Platform[] = ['youtube', 'tiktok', 'instagram', 'facebook'];
const LABEL: Record<Platform, string> = { youtube: 'YouTube Shorts', tiktok: 'TikTok', instagram: 'Instagram Reels', facebook: 'Facebook Reels' };

interface CreatorInfo {
  creator_nickname: string;
  creator_username: string;
  privacy_level_options: string[];
  max_video_post_duration_sec: number;
}

interface Target {
  on: boolean;
  accountId: string;
  privacy: string;
  custom: boolean;
  title: string;
  caption: string;
  categoryId: string;
}
type Targets = Record<Platform, Target>;
const each = (f: (p: Platform) => Target) => Object.fromEntries(PLATFORMS.map((p) => [p, f(p)])) as Targets;

export function PostView() {
  const { posts, load } = usePosts(100);
  const [clips, setClips] = useState<ClipDto[] | null>(null);
  const [social, setSocial] = useState<SocialOverview | null>(null);
  const [clipId, setClipId] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [tags, setTags] = useState('');
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState('');
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [creator, setCreator] = useState<Record<string, CreatorInfo | string>>({});
  const [targets, setTargets] = useState<Targets>(() => each((p) => ({ on: false, accountId: '', privacy: p === 'youtube' ? 'public' : p === 'tiktok' ? TIKTOK_PUBLIC : '', custom: false, title: '', caption: '', categoryId: '20' })));

  useEffect(() => {
    void api
      .get<{ items: ClipDto[] }>('/api/clips?status=RENDERED&sort=recent&pageSize=100')
      .then((r) => setClips(r.items.filter((c) => c.render?.status === 'COMPLETED' && c.render.outputKey)))
      .catch(() => setClips([]));
    void api.get<SocialOverview>('/api/social').then(setSocial).catch(() => setSocial({ platforms: [], accounts: [] }));
    const q = new URLSearchParams(window.location.search);
    if (q.get('connected')) toast.success(`${platformName(q.get('connected')!)} conectado`);
    if (q.get('connectError')) toast.error(q.get('connectError'));
    if (q.get('clip')) setClipId(q.get('clip')!);
    if (q.get('when')) {
      setWhen(q.get('when')!);
      setLater(true);
    }
  }, []);

  const accounts = useMemo(() => {
    const by: Record<Platform, SocialAccountView[]> = { youtube: [], tiktok: [], instagram: [], facebook: [] };
    for (const a of social?.accounts ?? []) by[a.platform]?.push(a);
    return by;
  }, [social]);
  // The first account of each network, until another is picked.
  useEffect(() => {
    setTargets((t) => each((p) => (!t[p].accountId && accounts[p][0] ? { ...t[p], accountId: accounts[p][0].id } : t[p])));
  }, [accounts]);

  const clip = clips?.find((c) => c.id === clipId) ?? null;
  useEffect(() => {
    if (!clip) return;
    setTitle(clip.title);
    setCaption(clip.description || clip.hook || '');
    setTags(clip.hashtags.map((t) => `#${t.replace(/^#+/, '')}`).join(' '));
    setPreview(null);
    if (clip.render?.outputKey) void signedUrl(clip.render.outputKey, 'render', clip.render.id).then(setPreview).catch(() => setPreview(null));
  }, [clip]);

  const already = useMemo(() => new Map((posts ?? []).filter((p) => p.clipId === clipId && isOn(p)).map((p) => [p.platform, p])), [posts, clipId]);

  // TikTok wants the account's options read before every post.
  const tiktok = targets.tiktok.accountId;
  useEffect(() => {
    if (!targets.tiktok.on || !tiktok || creator[tiktok]) return;
    void api
      .get<{ creator: CreatorInfo }>(`/api/social/accounts/${tiktok}/creator-info`)
      .then((r) => setCreator((c) => ({ ...c, [tiktok]: r.creator })))
      .catch((err) => setCreator((c) => ({ ...c, [tiktok]: describeError(err).message })));
  }, [targets.tiktok.on, tiktok, creator]);

  const set = (p: Platform, change: Partial<Target>) => setTargets((t) => ({ ...t, [p]: { ...t[p], ...change } }));
  const chosen = PLATFORMS.filter((p) => targets[p].on && targets[p].accountId && !already.has(p));
  const pick = (id: string) => {
    setClipId(id);
    setTargets((t) => each((p) => ({ ...t[p], on: false, custom: false, title: '', caption: '' })));
  };
  const missing = !clip ? 'Escolha um clipe' : !chosen.length ? 'Escolha uma rede' : later && !when ? 'Escolha o horário' : null;

  const submit = async () => {
    if (!clip || missing) return;
    setSending(true);
    try {
      await api.post('/api/social/posts', {
        clipId: clip.id,
        scheduleAt: later && when ? new Date(when).toISOString() : null,
        targets: chosen.map((p) => {
          const t = targets[p];
          return {
            accountId: t.accountId,
            title: t.custom && t.title ? t.title : title,
            caption: t.custom && t.caption ? t.caption : caption,
            hashtags: parseTags(tags),
            privacy: p === 'instagram' || p === 'facebook' ? null : t.privacy || null,
            options: p === 'youtube' ? { categoryId: t.categoryId } : {},
          };
        }),
      });
      toast.success(later ? 'Post agendado' : 'Postando');
      setTargets((t) => each((p) => ({ ...t[p], on: false })));
      void load();
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setSending(false);
      setAsking(false);
    }
  };

  if (social && social.accounts.length === 0)
    return (
      <div className="space-y-6">
        <PageHeader title="Postar" />
        <EmptyState icon={Send} title="Nenhuma conta conectada" description="Conecte YouTube, TikTok, Instagram ou Facebook para postar daqui." action={<Button asChild><Link href="/settings#social">Conectar contas</Link></Button>} />
        <History posts={posts} onChanged={() => void load()} />
      </div>
    );

  return (
    <div className="space-y-7">
      <PageHeader title="Postar" actions={<ModeChip />} />
      {!clip ? (
        <Picker clips={clips} posts={posts ?? []} onPick={pick} />
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(260px,340px)_minmax(0,1fr)] xl:gap-8">
          <div className="space-y-4 lg:sticky lg:top-6">
            <div className="glass p-2">
              {preview ? <video src={preview} controls playsInline className="mx-auto max-h-[60dvh] w-full rounded-xl bg-black" aria-label="Clipe pronto" /> : <Skeleton className="aspect-[9/16] max-h-[60dvh] w-full rounded-xl" />}
            </div>
            <div className="flex items-center gap-3 pl-1.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-medium">{clip.title}</p>
                <p className="truncate text-[13px] text-muted-foreground">{clip.projectName} · {formatDuration(clip.render?.durationSec || clip.durationSec)}</p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setClipId('')}><Replace /> Trocar</Button>
            </div>
          </div>
          <div className="min-w-0 space-y-7">
            <Panel title="Texto" className="space-y-4">
              <Labelled label="Título no YouTube" htmlFor="post-title"><Input id="post-title" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} /></Labelled>
              <Labelled label="Legenda" htmlFor="post-caption"><Textarea id="post-caption" value={caption} rows={4} maxLength={2000} onChange={(e) => setCaption(e.target.value)} /></Labelled>
              <Labelled label="Hashtags" htmlFor="post-tags"><Input id="post-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#shorts #lumo" /></Labelled>
            </Panel>
            <Panel title="Redes" className="space-y-1 p-3">
              {PLATFORMS.map((p) => (
                <Network
                  key={p} platform={p} target={targets[p]} accounts={accounts[p]} already={already.get(p)} title={title} caption={caption}
                  info={p === 'tiktok' && targets[p].accountId ? creator[targets[p].accountId] : undefined} onChange={(c) => set(p, c)}
                />
              ))}
            </Panel>
            <Panel title="Quando" className="space-y-4">
              <Segments label="Quando postar" value={later ? 'later' : 'now'} onChange={(v) => setLater(v === 'later')} options={[{ value: 'now', label: 'Agora', icon: Send }, { value: 'later', label: 'Agendar', icon: CalendarClock }]} />
              {later && <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="Dia e hora" />}
              <Button size="lg" className="w-full" disabled={Boolean(missing) || sending} loading={sending} onClick={() => (later ? void submit() : setAsking(true))}>
                {!missing && (later ? <CalendarClock /> : <Send />)} {missing ?? (later ? `Agendar em ${count(chosen.length, 'rede')}` : `Postar em ${count(chosen.length, 'rede')}`)}
              </Button>
            </Panel>
          </div>
        </div>
      )}
      <History posts={posts} onChanged={() => void load()} />
      <ConfirmDialog
        open={asking} onOpenChange={setAsking} loading={sending} onConfirm={() => void submit()} confirmLabel="Postar"
        title={`Postar em ${chosen.map(platformName).join(', ')}?`} description="O clipe vai ao ar agora. Cada vídeo sai uma vez por rede."
      />
    </div>
  );
}

function Picker({ clips, posts, onPick }: { clips: ClipDto[] | null; posts: Post[]; onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const shown = (clips ?? []).filter((c) => `${c.title} ${c.projectName}`.toLowerCase().includes(q.trim().toLowerCase()));
  if (clips?.length === 0) return <EmptyState icon={Film} title="Nenhum clipe renderizado" description="Renderize um clipe e ele aparece aqui, pronto para postar." action={<Button asChild><Link href="/projects">Abrir projetos</Link></Button>} />;
  return (
    <Panel title="Qual clipe?" bare trailing={<SearchField value={q} onChange={setQ} placeholder="Buscar clipe" className="w-44 sm:w-72" />}>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] items-start gap-x-4 gap-y-6">
        {!clips && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="aspect-[9/16] rounded-2xl" />)}
        {shown.slice(0, 48).map((c) => {
          const on = posts.filter((p) => p.clipId === c.id && isOn(p));
          return (
            <button key={c.id} type="button" onClick={() => onPick(c.id)} className="press group min-w-0 text-left">
              <Poster src={c.thumbnailKey ? localFileUrl(c.thumbnailKey) : null} className="aspect-[9/16] w-full rounded-2xl shadow-[0_12px_32px_rgb(0_0_0/.35)]">
                {c.favorite && <Star className="absolute right-3 top-3 size-4 fill-warning text-warning" />}
                <span className="absolute bottom-3 left-3 flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-[12px] tabular-nums"><Play className="size-3 fill-current" />{formatDuration(c.render?.durationSec || c.durationSec)}</span>
              </Poster>
              <span className="mt-2.5 line-clamp-2 px-1 text-[15px] font-medium leading-5">{c.title}</span>
              <span className="mt-0.5 block truncate px-1 text-[13px] text-muted-foreground">{on.length ? ((all) => (all.length > 2 ? `Já em ${all.length} redes` : `Já em ${all.join(' e ')}`))([...new Set(on.map((p) => platformName(p.platform)))]) : c.projectName}</span>
            </button>
          );
        })}
      </div>
      {clips && shown.length === 0 && <p className="py-12 text-center text-[15px] text-muted-foreground">Nenhum clipe com esse nome.</p>}
    </Panel>
  );
}

function Network({ platform: p, target: t, accounts, already, info, title, caption, onChange }: {
  platform: Platform; target: Target; accounts: SocialAccountView[]; already?: Post; info?: CreatorInfo | string; title: string; caption: string; onChange: (c: Partial<Target>) => void;
}) {
  const name = (a: SocialAccountView) => (a.handle ? `@${a.handle.replace(/^@+/, '')}` : a.name);
  const kind = already && kindOf(already);
  const at = already && instantOf(already);
  return (
    <div className={cn('rounded-xl px-3 transition-colors', t.on && 'bg-foreground/[0.04] pb-3.5')}>
      <div className="flex min-h-[60px] items-center gap-3.5">
        <PlatformMark platform={p} />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-medium leading-[21px]">{LABEL[p]}</p>
          {kind ? <Status tone={KIND_TONE[kind]}>{KIND_LABEL[kind]}{kind === 'scheduled' && at ? `, ${dayAndTime(at)}` : ''}</Status>
            : <p className="truncate text-[13px] leading-[18px] text-muted-foreground">{accounts.length ? name(accounts.find((a) => a.id === t.accountId) ?? accounts[0]!) : 'Sem conta conectada'}</p>}
        </div>
        {already?.url ? <Button asChild size="sm" variant="ghost"><a href={already.url} target="_blank" rel="noreferrer">Abrir</a></Button>
          : !accounts.length ? <Button asChild size="sm" variant="ghost"><Link href="/settings#social">Conectar</Link></Button>
          : !already && <Switch checked={t.on} onCheckedChange={(on) => onChange({ on })} aria-label={`Postar no ${LABEL[p]}`} />}
      </div>
      {t.on && !already && (
        <div className="space-y-3 sm:pl-[50px]">
          {accounts.length > 1 && (
            <Select value={t.accountId} onValueChange={(accountId) => onChange({ accountId })}>
              <SelectTrigger aria-label={`Conta do ${LABEL[p]}`}><SelectValue /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.id} value={a.id}>{name(a)}</SelectItem>)}</SelectContent>
            </Select>
          )}
          {p === 'youtube' && (
            <div className="grid grid-cols-2 gap-3">
              <Select value={t.privacy} onValueChange={(privacy) => onChange({ privacy })}>
                <SelectTrigger aria-label="Visibilidade no YouTube"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="public">Público</SelectItem><SelectItem value="unlisted">Não listado</SelectItem><SelectItem value="private">Privado</SelectItem></SelectContent>
              </Select>
              <Select value={t.categoryId} onValueChange={(categoryId) => onChange({ categoryId })}>
                <SelectTrigger aria-label="Categoria no YouTube"><SelectValue /></SelectTrigger>
                <SelectContent>{YT_CATEGORIES.map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {p === 'tiktok' && (typeof info === 'string' ? <p className="text-[13px] text-destructive">{info}</p> : !info ? <p className="text-[13px] text-muted-foreground">Lendo as opções da conta</p> : (
            <Labelled label={`Quem pode ver o post de ${info.creator_nickname}`}>
              <Select value={t.privacy} onValueChange={(privacy) => onChange({ privacy })}>
                <SelectTrigger aria-label="Quem pode ver no TikTok"><SelectValue placeholder="Escolha" /></SelectTrigger>
                <SelectContent>{[...new Set([TIKTOK_PUBLIC, ...info.privacy_level_options])].map((o) => <SelectItem key={o} value={o}>{TT_PRIVACY[o] ?? o}</SelectItem>)}</SelectContent>
              </Select>
            </Labelled>
          ))}
          <Setting title="Texto só desta rede"><Switch checked={t.custom} onCheckedChange={(custom) => onChange({ custom })} aria-label={`Texto só do ${LABEL[p]}`} /></Setting>
          {t.custom && p === 'youtube' && <Input value={t.title} maxLength={100} placeholder={title} onChange={(e) => onChange({ title: e.target.value })} aria-label="Título só do YouTube" />}
          {t.custom && <Textarea value={t.caption} rows={3} maxLength={2000} placeholder={caption} onChange={(e) => onChange({ caption: e.target.value })} aria-label={`Legenda só do ${LABEL[p]}`} />}
        </div>
      )}
    </div>
  );
}

type Shelf = 'queue' | 'out' | 'failed';
const SHELF: Record<Shelf, (p: Post) => boolean> = {
  queue: (p) => ['scheduled', 'working'].includes(kindOf(p)),
  out: (p) => ['live', 'draft'].includes(kindOf(p)),
  failed: (p) => ['failed', 'cancelled'].includes(kindOf(p)),
};

function History({ posts, onChanged }: { posts: Post[] | null; onChanged: () => void }) {
  const [shelf, setShelf] = useState<Shelf>('queue');
  const [all, setAll] = useState(false);
  if (!posts) return <Skeleton className="h-64 rounded-2xl" />;
  if (!posts.length) return null;
  const list = posts.filter(SHELF[shelf]);
  if (shelf === 'queue') list.sort((a, b) => (instantOf(a)?.getTime() ?? 0) - (instantOf(b)?.getTime() ?? 0));
  const n = (s: Shelf) => posts.filter(SHELF[s]).length;
  return (
    <Panel title="Seus posts" className="p-2.5">
      <Segments small label="Quais posts" value={shelf} onChange={(s) => { setShelf(s); setAll(false); }} className="mb-2" options={[{ value: 'queue', label: 'Na fila', count: n('queue') }, { value: 'out', label: 'No ar', count: n('out') }, { value: 'failed', label: 'Não saíram', count: n('failed') }]} />
      {list.length === 0 && <p className="py-10 text-center text-[15px] text-muted-foreground">Nada aqui.</p>}
      <div className="grid grid-cols-1 gap-x-3 xl:grid-cols-2">{list.slice(0, all ? undefined : 12).map((p) => <PostRow key={p.id} post={p} onChanged={onChanged} />)}</div>
      {!all && list.length > 12 && <Button variant="ghost" className="mt-1 w-full" onClick={() => setAll(true)}>Mostrar os {list.length}</Button>}
    </Panel>
  );
}
