'use client';

/**
 * Ajustes, Curtidas: on each network, the account that posts and the owner's
 * other accounts, all in one list, each with a switch to like every new post.
 */
import { useState } from 'react';
import { ChevronRight, ExternalLink, Heart, Link2, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { InlineError } from '@/components/common/error-state';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { PlatformMark } from '@/features/post/post-row';
import { api, describeError } from '@/lib/client/api';
import type { LikeGuide } from '@/social/like-guides';
import { nameOf, useSignIn } from './social';
import { useSetting } from './use-setting';

interface Who { name: string; handle: string | null; avatarUrl: string | null }
interface Liker { on: boolean; granted: boolean | null; liked: number; problem: string | null }
interface Network extends Liker { platform: 'youtube' | 'instagram' | 'facebook'; permission: string; guide: LikeGuide; accounts: Who[]; fans: Array<Who & Liker & { id: string }> }

const LABEL = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' };
const MOST = 3;
const HOW = {
  youtube: 'Na página do Google, escolha a outra conta.',
  instagram: 'Ela precisa ser Business ou Creator, ligada a uma Página sua. Se a Meta abrir com a conta antiga, toque em editar as configurações e marque a nova.',
  facebook: 'A Meta só deixa Páginas curtirem. Se ela abrir com a Página antiga, toque em editar as configurações e marque a nova.',
};

export function LikesPane() {
  const { data, problem, load } = useSetting<{ likes: Network[] }>('/api/social/likes');
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-96 rounded-2xl" />;
  return (
    <div className="space-y-4">
      <p className="px-1.5 text-[15px] leading-[21px] text-foreground/60">As contas ligadas curtem cada vídeo novo 2 minutos depois de postar.</p>
      {data.likes.map((n) => <NetworkPanel key={n.platform} network={n} onChange={() => void load()} />)}
      <p className="px-1.5 text-[13px] leading-[18px] text-foreground/50">Use só contas suas. São até {MOST} por rede além da que posta, porque muitas contas curtindo os mesmos vídeos pode contar como engajamento falso. O TikTok não deixa apps curtirem.</p>
    </div>
  );
}

function NetworkPanel({ network: n, onChange }: { network: Network; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<Network['fans'][number] | null>(null);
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
  const sign = useSignIn(n.platform, run, onChange);
  const change = (on: boolean, fan?: string) => void run(async () => { await api.put('/api/social/likes', { platform: n.platform, on, fan }); onChange(); });
  const test = (fan?: string) => void run(async () => {
    const { result } = await api.post<{ result: { done: boolean; error: string | null; title: string } }>('/api/social/likes', { platform: n.platform, fan });
    if (result.done) toast.success(`Curtiu: ${result.title}`);
    else toast.error(`Não curtiu: ${result.error}`);
    onChange();
  });
  const missing = n.platform === 'youtube' ? 'Falta sua permissão no Google. Conecte de novo e aceite a parte de gerenciar o YouTube.' : `Falta a permissão ${n.permission}. Confira se ela está no seu app da Meta e conecte de novo.`;
  return (
    <section aria-label={LABEL[n.platform]} className="glass space-y-4 p-[18px]">
      <div className="flex items-center gap-3.5"><PlatformMark platform={n.platform} /><h3 className="text-[17px] font-medium leading-[23px]">{LABEL[n.platform]}</h3></div>
      <Guide guide={n.guide} />
      {n.accounts.length === 0 ? (
        <p className="text-[15px] leading-[21px] text-muted-foreground">Nenhuma conta posta aqui ainda. <a href="#social" className="text-tint">Conectar em Redes sociais</a></p>
      ) : (
        <>
          <ul className="well divide-y divide-foreground/[0.06] px-4">
            <LikerRow who={n.accounts[0]!} name={n.accounts.map(nameOf).join(', ')} role="Posta e curte os próprios vídeos" liker={n} missing={missing} busy={busy} onSwitch={(on) => change(on)} onTest={() => test()} onConnect={() => void sign.start({})} />
            {n.fans.map((f) => <LikerRow key={f.id} who={f} name={nameOf(f)} role="Só curte. Nada é postado nela" liker={f} missing={missing} busy={busy} onSwitch={(on) => change(on, f.id)} onTest={() => test(f.id)} onConnect={() => void sign.start({ fan: f.id })} onRemove={() => setLeaving(f)} />)}
          </ul>
          {sign.form}
          {n.fans.length < MOST && (
            <div className="space-y-2">
              <Button variant="secondary" disabled={busy} onClick={() => void sign.start({ fan: true })}><Plus /> Adicionar outra conta</Button>
              <p className="text-[13px] leading-[18px] text-muted-foreground">{HOW[n.platform]}</p>
            </div>
          )}
        </>
      )}
      <ConfirmDialog open={Boolean(leaving)} onOpenChange={(o) => !o && setLeaving(null)} destructive loading={busy} title={leaving ? `Remover ${nameOf(leaving)}?` : ''} description="O login dela é apagado e ela para de curtir." confirmLabel="Remover" onConfirm={() => leaving && void run(async () => { await api.delete(`/api/social/likes?platform=${n.platform}&fan=${encodeURIComponent(leaving.id)}`); setLeaving(null); onChange(); })} />
    </section>
  );
}

/** The network's whole path, from nothing to the first like, and what to do when it refuses. */
function Guide({ guide }: { guide: LikeGuide }) {
  return (
    <details className="group well px-4">
      <summary className="press flex min-h-[52px] cursor-pointer list-none items-center gap-2 text-[15px] [&::-webkit-details-marker]:hidden"><span className="flex-1">Como fazer, passo a passo</span><ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden /></summary>
      <div className="space-y-6 pb-5 pt-1">
        <p className="text-[15px] leading-[21px] text-muted-foreground"><span className="text-foreground">Você precisa de: </span>{guide.needs}</p>
        {guide.parts.map((part, i) => (
          <section key={part.title} className="space-y-2.5">
            <h4 className="text-[15px] font-semibold leading-[21px]">{i + 1}. {part.title}</h4>
            <ol className="space-y-2">
              {part.steps.map((step, at) => <li key={step} className="flex gap-3 text-[15px] leading-[21px]"><span aria-hidden className="grid size-[22px] shrink-0 place-items-center rounded-full bg-foreground/10 text-[12px] font-medium tabular-nums">{at + 1}</span><span className="min-w-0 flex-1 text-foreground/80">{step}</span></li>)}
            </ol>
            {part.link && <Button asChild size="sm" variant="ghost" className="-ml-2"><a href={part.link.href} target="_blank" rel="noreferrer"><ExternalLink /> {part.link.label}</a></Button>}
          </section>
        ))}
        <section className="space-y-2.5">
          <h4 className="text-[15px] font-semibold leading-[21px]">Se der errado</h4>
          <dl className="space-y-3">{guide.trouble.map((t) => <div key={t.when} className="text-[15px] leading-[21px]"><dt>{t.when}</dt><dd className="text-muted-foreground">{t.do}</dd></div>)}</dl>
        </section>
        <p className="text-[13px] leading-[18px] text-muted-foreground">Escrito em dezembro de 2026. As redes às vezes trocam o nome de um menu.</p>
      </div>
    </details>
  );
}

function LikerRow({ who, name, role, liker: l, missing, busy, onSwitch, onTest, onConnect, onRemove }: { who: Who; name: string; role: string; liker: Liker; missing: string; busy: boolean; onSwitch: (on: boolean) => void; onTest: () => void; onConnect: () => void; onRemove?: () => void }) {
  return (
    <li className="space-y-2.5 py-3">
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- the network's own small picture */}
        {who.avatarUrl ? <img src={who.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-9 shrink-0 rounded-full object-cover" /> : <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground/10 text-[15px] font-medium">{who.name.slice(0, 1).toUpperCase()}</span>}
        <span className="min-w-0 flex-1"><span className="block truncate text-[15px] leading-[21px]">{name}</span><span className="block text-[13px] leading-[18px] text-muted-foreground">{role}</span></span>
        {onRemove && <Button size="icon-sm" variant="ghost" disabled={busy} onClick={onRemove} aria-label={`Remover ${name}`}><X /></Button>}
        <Switch checked={l.on} disabled={busy} onCheckedChange={onSwitch} aria-label={`Curtir com ${name}`} />
      </div>
      {l.granted === false ? (
        <><p className="text-[13px] leading-[18px] text-muted-foreground">{missing}</p><Button size="sm" variant="secondary" disabled={busy} onClick={onConnect}><Link2 /> Conectar de novo</Button></>
      ) : l.on && (
        <>
          {l.problem && <p className="text-[13px] leading-[18px] text-destructive">A última curtida falhou: {l.problem}</p>}
          <div className="flex items-center gap-3"><Button size="sm" variant="secondary" disabled={busy} onClick={onTest}><Heart /> Testar no último post</Button>{l.liked > 0 && <span className="text-[13px] text-muted-foreground">{l.liked === 1 ? '1 vídeo curtido' : `${l.liked} vídeos curtidos`}</span>}</div>
        </>
      )}
    </li>
  );
}
