'use client';

/**
 * Ajustes, Redes sociais: the developer app for each platform (client id,
 * secret, redirect URI) and the accounts connected through it.
 *
 * Connecting never needs ClipForge to be reachable from the internet: the
 * platform sends the browser back to a loopback address that does not load,
 * and the owner pastes that address here. The secret and the tokens stay on
 * the server; this page only learns whether a secret is saved.
 */
import { useState } from 'react';
import { ChartNoAxesColumn, ChevronDown, ExternalLink, Heart, Link2, X } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { InlineError } from '@/components/common/error-state';
import { Labelled, Status } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { PlatformMark } from '@/features/post/post-row';
import { api, describeError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { useSetting } from './use-setting';

export interface SocialAccountView {
  id: string;
  platform: 'youtube' | 'tiktok' | 'instagram' | 'facebook';
  name: string;
  handle: string | null;
  avatarUrl?: string | null;
  lastError: string | null;
  expiresAt: string | null;
}

export interface SocialPlatformView {
  id: SocialAccountView['platform'];
  label: string;
  scopes: string[];
  notes: string[];
  config: { clientId: string; hasSecret: boolean; redirectUri: string; defaultRedirectUri: string; ready: boolean; sharedApp?: 'instagram' | null };
}

export interface SocialOverview {
  platforms: SocialPlatformView[];
  accounts: SocialAccountView[];
}

/** Which numbers an account may read (GET /api/analytics/access). */
interface Access { platform: string; problem: string | null; permissions: Array<{ permission: string; opens: string; granted: boolean }> }

const OPENS: Record<string, string> = {
  'yt-analytics.readonly': 'tempo assistido, curva de retenção, origem das views, público e inscritos por vídeo',
  'yt-analytics-monetary.readonly': 'receita e CPM, se o canal for monetizado',
  'video.list': 'views, curtidas, comentários e envios de cada vídeo',
  'user.info.stats': 'seguidores e total de curtidas',
  instagram_manage_insights: 'views, alcance, tempo assistido, envios e salvamentos de cada Reel, e o público',
  instagram_manage_comments: 'o texto dos comentários',
  read_insights: 'views, tempo assistido, retenção e seguidores ganhos por Reel, e os números da Página',
  pages_read_user_content: 'o texto dos comentários',
};

/** Liking our own posts on one network (GET /api/social/likes). */
interface Like { platform: string; on: boolean; permission: string; granted: boolean | null; liked: number; problem: string | null; fan: null | { name: string; handle: string | null; avatarUrl: string | null; on: boolean; granted: boolean | null; liked: number; problem: string | null } }

const META = { href: 'https://developers.facebook.com/apps', name: 'Meta for Developers', id: 'App ID', secret: 'App secret' };
const CONSOLE: Record<SocialPlatformView['id'], typeof META> = {
  youtube: { href: 'https://console.cloud.google.com/apis/credentials', name: 'Google Cloud', id: 'Client ID', secret: 'Client secret' },
  tiktok: { href: 'https://developers.tiktok.com/apps', name: 'TikTok for Developers', id: 'Client key', secret: 'Client secret' },
  instagram: META,
  facebook: META,
};
const nameOf = (a: SocialAccountView) => (a.handle ? `@${a.handle.replace(/^@+/, '')}` : a.name);

export function SocialPane() {
  const { data, problem, load } = useSetting<SocialOverview>('/api/social');
  // Asks the platforms themselves, so it comes after the page.
  const access = useSetting<{ accounts: Access[] }>('/api/analytics/access');
  const likes = useSetting<{ likes: Like[] }>('/api/social/likes');
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-96 rounded-2xl" />;
  return (
    <div className="space-y-4">
      {data.platforms.map((p) => <PlatformPane key={p.id} platform={p} accounts={data.accounts.filter((a) => a.platform === p.id)} access={access.data?.accounts.find((a) => a.platform === p.id)} like={likes.data?.likes.find((l) => l.platform === p.id)} onChange={() => { void load(); void access.load(); void likes.load(); }} />)}
      <p className="px-1.5 text-[13px] leading-[18px] text-foreground/50">Pelas APIs oficiais, com os seus próprios apps de desenvolvedor. Segredos e logins ficam criptografados neste servidor.</p>
    </div>
  );
}

function PlatformPane({ platform: p, accounts, access, like, onChange }: { platform: SocialPlatformView; accounts: SocialAccountView[]; access?: Access; like?: Like; onChange: () => void }) {
  const locked = access?.permissions.filter((s) => !s.granted) ?? [];
  const [open, setOpen] = useState(!p.config.ready);
  const [pending, setPending] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<SocialAccountView | null>(null);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setBusy(false);
    }
  };
  const tryIt = (fan?: boolean) => run(async () => {
    const { result } = await api.post<{ result: { done: boolean; error: string | null; title: string } }>('/api/social/likes', { platform: p.id, fan });
    if (result.done) toast.success(`Curtiu: ${result.title}`);
    else toast.error(`Não curtiu: ${result.error}`);
    onChange();
  });
  const connect = (metrics?: boolean, fan?: boolean) => run(async () => {
    const r = await api.post<{ authorizeUrl: string; redirectUri: string }>('/api/social/oauth/start', { platform: p.id, metrics, fan });
    setPending(r.redirectUri);
    setPasted('');
    window.open(r.authorizeUrl, '_blank', 'noopener');
  });
  const finish = () => run(async () => {
    const r = await api.post<{ account: SocialAccountView }>('/api/social/oauth/finish', { url: pasted });
    toast.success(`${nameOf(r.account)} conectada`);
    setPending(null);
    onChange();
  });
  return (
    <section aria-label={p.label} className="glass space-y-4 p-[18px]">
      <div className="flex items-center gap-3.5">
        <PlatformMark platform={p.id} />
        <div className="min-w-0 flex-1">
          <h3 className="text-[17px] font-medium leading-[23px]">{p.label}</h3>
          <Status tone={accounts.some((a) => a.lastError) ? 'bad' : accounts.length ? 'good' : 'quiet'}>{accounts.length ? (accounts.length === 1 ? '1 conta' : `${accounts.length} contas`) : p.config.ready ? 'Nenhuma conta' : 'Falta o app de desenvolvedor'}</Status>
        </div>
        {p.config.ready && <Button variant={accounts.length ? 'outline' : 'default'} disabled={busy} onClick={() => void connect()}><Link2 /> Conectar</Button>}
      </div>
      {accounts.length > 0 && (
        <ul className="well divide-y divide-foreground/[0.06] px-4">
          {accounts.map((a) => (
            <li key={a.id} className="flex min-h-[52px] items-center gap-3 py-1.5">
              <span className="min-w-0 flex-1"><span className="block truncate text-[15px]">{nameOf(a)}</span>{a.lastError && <span className="block text-[13px] leading-[18px] text-destructive">{a.lastError}</span>}</span>
              <Button size="icon-sm" variant="ghost" onClick={() => setLeaving(a)} aria-label={`Desconectar ${nameOf(a)}`}><X /></Button>
            </li>
          ))}
        </ul>
      )}
      {pending && (
        <form className="well space-y-3 p-4" onSubmit={(e) => { e.preventDefault(); void finish(); }}>
          <p className="text-[15px] leading-[21px]">Aprove na aba que abriu. Ela vai parar em <span className="break-all text-tint">{pending}</span>, que não carrega: é assim mesmo. Copie o endereço inteiro da barra e cole aqui.</p>
          <div className="flex gap-2.5"><Input value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={`${pending}?code=…`} aria-label="Endereço copiado" autoComplete="off" /><Button type="submit" className="h-12" disabled={busy || !pasted.trim()}>Concluir</Button></div>
        </form>
      )}
      {accounts.length > 0 && locked.length > 0 && (
        <div className="well space-y-3 p-4">
          <p className="text-[15px] leading-[21px]">Dá para ler mais números desta rede: {locked.map((s) => OPENS[s.permission.split('/').pop()!] ?? s.permission).join('; ')}.</p>
          {p.id !== 'youtube' && <p className="text-[13px] leading-[18px] text-muted-foreground">Antes, adicione ao seu app no {CONSOLE[p.id].name}: {locked.map((s) => s.permission).join(', ')}. Sem isso o login é recusado.</p>}
          {p.id === 'youtube' && <p className="text-[13px] leading-[18px] text-muted-foreground">Antes, ative a “YouTube Analytics API” no mesmo projeto do Google Cloud.</p>}
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void connect(true)}><ChartNoAxesColumn /> Liberar métricas</Button>
        </div>
      )}
      {accounts.length > 0 && like && (
        <div className="well space-y-3 p-4">
          <div className="flex items-center gap-4">
            <span className="min-w-0 flex-1"><span className="block text-[15px] leading-[21px]">Curtir meus próprios posts</span><span className="block text-[13px] leading-[18px] text-muted-foreground">A conta curte cada vídeo novo 2 minutos depois de postar.</span></span>
            <Switch checked={like.on} disabled={busy} onCheckedChange={(on) => void run(async () => { await api.put('/api/social/likes', { platform: p.id, on }); onChange(); })} aria-label={`Curtir meus próprios posts no ${p.label}`} />
          </div>
          {like.on && like.granted === false && (
            <>
              <p className="text-[13px] leading-[18px] text-muted-foreground">{p.id === 'youtube' ? 'Falta sua permissão no Google. Conecte de novo e aceite a parte de gerenciar o YouTube.' : `Falta a permissão. Adicione ${like.permission} ao seu app no Meta for Developers e conecte de novo. Sem isso o login é recusado; se acontecer, desligue esta chave.`}</p>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void connect()}><Link2 /> Conectar de novo</Button>
            </>
          )}
          {like.on && like.granted !== false && like.liked > 0 && <p className="text-[13px] leading-[18px] text-muted-foreground">{like.liked === 1 ? '1 vídeo curtido.' : `${like.liked} vídeos curtidos.`}</p>}
          {like.on && like.granted !== false && like.problem && <p className="text-[13px] leading-[18px] text-destructive">A última curtida falhou: {like.problem}</p>}
          {like.on && like.granted !== false && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void tryIt()}><Heart /> Testar no último post</Button>}
        </div>
      )}
      {accounts.length > 0 && like && (
        <div className="well space-y-3 p-4">
          <div className="flex items-center gap-4">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] leading-[21px]">{like.fan ? `Curtir com ${like.fan.handle ? `@${like.fan.handle.replace(/^@+/, '')}` : like.fan.name}` : 'Curtir com outra conta minha'}</span>
              <span className="block text-[13px] leading-[18px] text-muted-foreground">{like.fan ? 'Ela curte cada vídeo novo 2 minutos depois de postar. Nada é postado nela.' : p.id === 'youtube' ? 'Entre com a sua outra conta do Google. Ela só curte, nada é postado nela.' : p.id === 'instagram' ? 'Ela precisa ser Business ou Creator, ligada a uma Página sua. Só curte, nada é postado nela.' : 'A Meta só deixa Páginas curtirem: escolha outra Página sua. Nada é postado nela.'}</span>
            </span>
            {like.fan
              ? <><Button size="icon-sm" variant="ghost" disabled={busy} onClick={() => void run(async () => { await api.delete(`/api/social/likes?platform=${p.id}`); onChange(); })} aria-label="Remover a outra conta"><X /></Button><Switch checked={like.fan.on} disabled={busy} onCheckedChange={(on) => void run(async () => { await api.put('/api/social/likes', { platform: p.id, on, fan: true }); onChange(); })} aria-label={`Curtir com a outra conta no ${p.label}`} /></>
              : <Button size="sm" variant="secondary" disabled={busy} onClick={() => void connect(false, true)}><Link2 /> Conectar</Button>}
          </div>
          {like.fan?.granted === false && <p className="text-[13px] leading-[18px] text-muted-foreground">Falta a permissão {like.permission}. Conecte de novo e aceite tudo. <button type="button" className="text-tint" disabled={busy} onClick={() => void connect(false, true)}>Conectar de novo</button></p>}
          {like.fan?.on && like.fan.liked > 0 && <p className="text-[13px] leading-[18px] text-muted-foreground">{like.fan.liked === 1 ? '1 vídeo curtido.' : `${like.fan.liked} vídeos curtidos.`}</p>}
          {like.fan?.on && like.fan.problem && <p className="text-[13px] leading-[18px] text-destructive">A última curtida falhou: {like.fan.problem}</p>}
          {like.fan?.on && like.fan.granted !== false && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void tryIt(true)}><Heart /> Testar no último post</Button>}
        </div>
      )}
      {access?.problem && accounts.length > 0 && <p className="text-[13px] leading-[18px] text-destructive">Métricas: {/can no longer be read/.test(access.problem) ? 'o login salvo não abre mais. Conecte a conta de novo.' : access.problem}</p>}
      <Button variant="ghost" size="sm" className="-ml-2" aria-expanded={open} onClick={() => setOpen((v) => !v)}>App de desenvolvedor <ChevronDown className={cn('transition-transform', open && 'rotate-180')} /></Button>
      {open && <AppForm key={`${p.config.clientId}|${p.config.redirectUri}`} platform={p} busy={busy} onSave={(change) => run(async () => { await api.patch('/api/social/config', { platform: p.id, ...change }); toast.success(`App do ${p.label} salvo`); onChange(); })} />}
      <ConfirmDialog open={Boolean(leaving)} onOpenChange={(o) => !o && setLeaving(null)} destructive loading={busy} title={leaving ? `Desconectar ${nameOf(leaving)}?` : ''} description="O login é apagado. O histórico de posts fica." confirmLabel="Desconectar" onConfirm={() => leaving && void run(async () => { await api.delete(`/api/social/accounts/${leaving.id}`); setLeaving(null); onChange(); })} />
    </section>
  );
}

function AppForm({ platform: p, busy, onSave }: { platform: SocialPlatformView; busy: boolean; onSave: (change: { clientId: string; clientSecret?: string; redirectUri: string }) => Promise<void> }) {
  const [clientId, setClientId] = useState(p.config.clientId);
  const [secret, setSecret] = useState('');
  const [redirect, setRedirect] = useState(p.config.redirectUri);
  const site = CONSOLE[p.id];
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void onSave({ clientId, ...(secret ? { clientSecret: secret } : {}), redirectUri: redirect === p.config.defaultRedirectUri ? '' : redirect }).then(() => setSecret('')); }}>
      <ul className="list-disc space-y-1 pl-5 text-[13px] leading-[18px] text-muted-foreground marker:text-foreground/30">
        {p.config.sharedApp === 'instagram' && <li>Usando o app da Meta do Instagram. Preencha abaixo só para usar outro app no Facebook.</li>}
        {p.notes.map((n) => <li key={n}>{n}</li>)}
      </ul>
      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled label={site.id} htmlFor={`${p.id}-id`}><Input id={`${p.id}-id`} value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" /></Labelled>
        <Labelled label={site.secret} htmlFor={`${p.id}-secret`}><Input id={`${p.id}-secret`} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={p.config.hasSecret ? 'Salvo. Digite para trocar' : ''} autoComplete="new-password" /></Labelled>
        <Labelled label="Redirect URI" htmlFor={`${p.id}-redirect`} hint="Cadastre exatamente este endereço no app." className="sm:col-span-2"><Input id={`${p.id}-redirect`} value={redirect} onChange={(e) => setRedirect(e.target.value)} autoComplete="off" /></Labelled>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <Button type="submit" variant="secondary" disabled={busy || !clientId.trim()}>Salvar app</Button>
        <Button asChild variant="ghost"><a href={site.href} target="_blank" rel="noreferrer"><ExternalLink /> {site.name}</a></Button>
      </div>
    </form>
  );
}
