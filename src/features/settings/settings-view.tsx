'use client';

/**
 * Ajustes: the parts in a list on the left, the one chosen on the right. On
 * a phone the list comes first and opens a part. The part is kept in the
 * address (#social), so a link can point at one. Changes save as they are made.
 */
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AudioWaveform, BellRing, ChevronLeft, Cookie, GraduationCap, Heart, LogOut, Plug, Rocket, Send, Server, Trophy, UserRound, WandSparkles } from 'lucide-react';
import { toast } from 'sonner';
import { InlineError } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Gem, Labelled, Panel, Row, Segments } from '@/components/glass';
import { Choice, Toggle } from '@/components/glass/controls';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { api, describeError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { LANGUAGE_OPTIONS } from '@/lib/words';
import { EnginePane, McpPane, TastePane } from './ai';
import { CookiesPane, PushPane, ServerPane } from './server';
import { LikesPane } from './likes';
import { SocialPane } from './social';
import { ModesPane } from '@/features/post/modes';
import { useSetting } from './use-setting';

const PARTS = [
  { id: 'account', name: 'Sua conta', detail: 'Nome e e-mail', icon: UserRound, hue: 285 },
  { id: 'projects', name: 'Novos projetos', detail: 'O que já vem escolhido', icon: WandSparkles, hue: 165 },
  { id: 'social', name: 'Redes sociais', detail: 'Contas para postar', icon: Send, hue: 252 },
  { id: 'likes', name: 'Curtidas', detail: 'Quem curte seus posts', icon: Heart, hue: 0 },
  { id: 'modes', name: 'Modos de postagem', detail: 'Manual, Regrado ou Sem leis', icon: Rocket, hue: 20 },
  { id: 'ai', name: 'IA', detail: 'Quem escolhe os clipes', icon: AudioWaveform, hue: 345 },
  { id: 'mcp', name: 'Claude', detail: 'Conectar pelo MCP', icon: Plug, hue: 28 },
  { id: 'push', name: 'Avisos no celular', detail: 'Posts, falhas e metas', icon: BellRing, hue: 78 },
  { id: 'taste', name: 'Seu gosto', detail: 'O que as edições ensinaram', icon: GraduationCap, hue: 130 },
  { id: 'cookies', name: 'Cookies do YouTube', detail: 'Quando o link é recusado', icon: Cookie, hue: 50 },
  { id: 'server', name: 'Servidor', detail: 'O que está funcionando', icon: Server, hue: 210 },
] as const;
type Part = (typeof PARTS)[number]['id'];

interface SettingsData {
  settings: { defaultLanguage: string; defaultAspect: string; defaultClipCount: string; defaultDuration: string; emailNotifications: boolean; autoApplyBrandKit: boolean; autoZoom: boolean };
  account: { id: string; name: string; email: string; createdAt: string };
}

export function SettingsView({ canSignOut }: { canSignOut: boolean }) {
  const [part, setPart] = useState<Part | null>(null);
  useEffect(() => {
    const read = () => setPart(PARTS.find((p) => p.id === window.location.hash.slice(1))?.id ?? null);
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  const shown = part ?? 'account';
  const at = PARTS.find((p) => p.id === shown)!;
  const go = (id: Part | null) => {
    window.history.pushState(null, '', id ? `#${id}` : window.location.pathname);
    setPart(id);
    window.scrollTo({ top: 0 });
  };
  return (
    <div className="space-y-6">
      <div className={cn(part && 'max-lg:hidden')}><PageHeader title="Ajustes" /></div>
      <div className="grid items-start gap-8 lg:grid-cols-[300px_minmax(0,720px)]">
        <nav aria-label="Partes dos ajustes" className={cn('glass p-2.5 lg:sticky lg:top-6', part && 'max-lg:hidden')}>
          {PARTS.map((p) => <Row key={p.id} onClick={() => go(p.id)} className={cn(p.id === shown && 'lg:bg-foreground/10')} lead={<Gem icon={p.icon} hue={p.hue} size={40} />} title={p.name} detail={p.detail} />)}
          <Row href="/viewx" lead={<Gem icon={Trophy} hue={85} size={40} />} title="Viewx" detail="Conta, intervalo e custos" />
        </nav>
        <div className={cn('min-w-0 space-y-6', !part && 'max-lg:hidden')}>
          <div className="flex items-center gap-2 lg:pl-1.5">
            <Button size="icon" variant="ghost" className="lg:hidden" onClick={() => go(null)} aria-label="Voltar para os ajustes"><ChevronLeft /></Button>
            <h2 className="text-[22px] font-semibold leading-7 tracking-[-0.02em]">{at.name}</h2>
          </div>
          {shown === 'account' && <Account canSignOut={canSignOut} />}
          {shown === 'projects' && <Projects />}
          {shown === 'social' && <SocialPane />}
          {shown === 'likes' && <LikesPane />}
          {shown === 'modes' && <ModesPane />}
          {shown === 'ai' && <EnginePane />}
          {shown === 'mcp' && <McpPane />}
          {shown === 'push' && <PushPane />}
          {shown === 'taste' && <TastePane />}
          {shown === 'cookies' && <CookiesPane />}
          {shown === 'server' && <ServerPane />}
        </div>
      </div>
    </div>
  );
}

function Account({ canSignOut }: { canSignOut: boolean }) {
  const router = useRouter();
  const { data, problem, busy, run } = useSetting<SettingsData>('/api/settings');
  const [name, setName] = useState('');
  const [leaving, setLeaving] = useState(false);
  useEffect(() => setName(data?.account.name ?? ''), [data]);
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-60 rounded-2xl" />;
  const signOut = async () => {
    setLeaving(true);
    try {
      await api.post('/api/auth/logout');
      router.push('/login');
      router.refresh();
    } catch (err) {
      toast.error(describeError(err).message);
      setLeaving(false);
    }
  };
  return (
    <>
      <Panel className="space-y-5">
        <div>
          <p className="truncate text-[17px] font-medium">{data.account.email}</p>
          <p className="text-[13px] text-muted-foreground">Desde {new Date(data.account.createdAt).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</p>
        </div>
        <form className="flex items-end gap-2.5" onSubmit={(e) => { e.preventDefault(); void run(() => api.patch<SettingsData>('/api/settings', { name: name.trim() }), 'Nome salvo').then((ok) => ok && router.refresh()); }}>
          <Labelled label="Seu nome" htmlFor="account-name" className="flex-1"><Input id="account-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Labelled>
          {name.trim() !== data.account.name && <Button type="submit" className="h-12" disabled={busy || !name.trim()}>Salvar</Button>}
        </form>
      </Panel>
      {/* With SINGLE_USER there is no session to leave. */}
      {canSignOut && <Button variant="outline" loading={leaving} onClick={() => void signOut()}><LogOut /> Sair da conta</Button>}
    </>
  );
}

function Projects() {
  const { data, setData, problem, run } = useSetting<SettingsData>('/api/settings');
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-96 rounded-2xl" />;
  const s = data.settings;
  const set = (change: Partial<SettingsData['settings']>) => {
    setData({ ...data, settings: { ...s, ...change } });
    void run(() => api.patch<SettingsData>('/api/settings', change)).then((ok) => !ok && setData(data));
  };
  return (
    <>
      <Panel className="space-y-5">
        <Labelled label="Formato"><Segments small label="Formato" value={s.defaultAspect} onChange={(v) => set({ defaultAspect: v })} options={[{ value: '9:16', label: '9:16 vertical' }, { value: '1:1', label: '1:1' }, { value: '16:9', label: '16:9' }]} /></Labelled>
        <Labelled label="Clipes por vídeo"><Segments small label="Clipes por vídeo" value={s.defaultClipCount} onChange={(v) => set({ defaultClipCount: v })} options={[{ value: 'auto', label: 'Automático' }, { value: '3', label: '3' }, { value: '5', label: '5' }, { value: '10', label: '10' }]} /></Labelled>
        <Labelled label="Duração"><Segments small label="Duração" value={s.defaultDuration} onChange={(v) => set({ defaultDuration: v })} options={[{ value: '15-30', label: '15 a 30 s' }, { value: '15-45', label: '15 a 45 s' }, { value: '30-60', label: '30 a 60 s' }, { value: '60-90', label: '60 a 90 s' }]} /></Labelled>
        <Labelled label="Idioma falado" htmlFor="default-language"><Choice id="default-language" value={s.defaultLanguage} onChange={(v) => set({ defaultLanguage: v })} options={LANGUAGE_OPTIONS} /></Labelled>
      </Panel>
      <Panel className="space-y-2">
        <Toggle title="Usar minha marca" detail="Cores e marca d’água já ligadas nos novos projetos" checked={s.autoApplyBrandKit} onChange={(v) => set({ autoApplyBrandKit: v })} />
        <Toggle title="Zoom automático" detail="Aproxima quando a voz sobe. Desligar vale para todos os clipes, até os prontos; o zoom do editor continua" checked={s.autoZoom} onChange={(v) => set({ autoZoom: v })} />
        <Toggle title="E-mail quando terminar" detail="Os avisos no sino aparecem sempre" checked={s.emailNotifications} onChange={(v) => set({ emailNotifications: v })} />
      </Panel>
    </>
  );
}
