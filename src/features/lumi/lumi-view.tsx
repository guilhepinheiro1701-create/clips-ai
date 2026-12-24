'use client';

/** Lumi's own section: the conversation, the earlier ones, and what it knows. */
import { useCallback, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { BookOpen, MessageSquare, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Panel } from '@/components/glass';
import { LumiChat } from '@/components/lumi/chat';
import { useLumiState } from '@/components/lumi/use-lumi';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { useSetting } from '@/features/settings/use-setting';
import { api } from '@/lib/client/api';
import { cn, formatRelativeTime } from '@/lib/utils';

export function LumiView() {
  const params = useSearchParams();
  const [chat, setChat] = useState<string | null>(params.get('chat'));
  const [panel, setPanel] = useState<'chats' | 'knows' | null>(null);
  const { state, reload } = useLumiState();
  const pick = useCallback((id: string | null) => {
    setChat(id);
    // Not a navigation: the page, and an answer being written, stay.
    window.history.replaceState(null, '', id ? `/lumi?chat=${id}` : '/lumi');
    void reload();
  }, [reload]);
  const chats = state?.chats ?? [];
  const list = !chats.length ? <p className="px-2 text-[15px] text-muted-foreground">Nenhuma conversa ainda.</p> : (
    <ul className="space-y-0.5">{chats.map((c) => <Chat key={c.id} chat={c} on={c.id === chat} onPick={() => { pick(c.id); setPanel(null); }} onGone={() => (c.id === chat ? pick(null) : void reload())} />)}</ul>
  );
  return (
    <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_280px]">
      <div className="flex min-w-0 flex-col">
        <div className="flex items-center gap-1">
          <h1 className="mr-auto min-w-0 truncate pl-1 text-[22px] font-semibold tracking-[-0.02em]">{chats.find((c) => c.id === chat)?.title ?? 'Lumi'}</h1>
          <Button variant="ghost" size="icon" aria-label="O que o Lumi sabe" onClick={() => setPanel('knows')}><BookOpen /></Button>
          <Button variant="ghost" size="icon" className="xl:hidden" aria-label="Conversas" onClick={() => setPanel('chats')}><MessageSquare /></Button>
          <Button variant="ghost" size="icon" aria-label="Nova conversa" onClick={() => pick(null)}><Plus /></Button>
        </div>
        <LumiChat state={state} chatId={chat} onChat={pick} />
      </div>
      <aside className="sticky top-8 hidden max-h-[calc(100dvh-4rem)] overflow-y-auto xl:block"><p className="pb-2 pl-2 text-[13px] font-medium text-foreground/50">Conversas</p>{list}</aside>
      <Sheet open={panel !== null} onOpenChange={(o) => !o && setPanel(null)}>
        <SheetContent side="right" className="w-full gap-0 overflow-y-auto rounded-l-3xl p-4 pt-5 sm:max-w-[480px]">
          <SheetTitle className="mb-5 pl-1.5">{panel === 'chats' ? 'Conversas' : 'O que o Lumi sabe'}</SheetTitle>
          <SheetDescription className="sr-only">{panel === 'chats' ? 'Conversas anteriores' : 'Memória, lições do canal e estudo'}</SheetDescription>
          {panel === 'chats' ? list : <Knows />}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Chat({ chat: c, on, onPick, onGone }: { chat: { id: string; title: string; updatedAt: string }; on: boolean; onPick: () => void; onGone: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <li className={cn('group flex items-center rounded-lg', on ? 'bg-primary/15' : 'hover:bg-foreground/[0.06]')}>
      <button type="button" onClick={onPick} aria-current={on || undefined} className="press min-w-0 flex-1 px-3 py-2 text-left">
        <span className="block truncate text-sm font-medium leading-5">{c.title}</span>
        <span className="block text-[12px] leading-4 text-foreground/50">{formatRelativeTime(c.updatedAt)}</span>
      </button>
      <button type="button" onClick={() => setAsking(true)} aria-label={`Apagar ${c.title}`} className="press mr-1 grid size-9 shrink-0 place-items-center rounded-full text-foreground/40 hover:text-foreground xl:opacity-0 xl:focus-visible:opacity-100 xl:group-hover:opacity-100"><Trash2 className="size-4" /></button>
      <ConfirmDialog open={asking} onOpenChange={setAsking} title="Apagar esta conversa?" description="O que o Lumi lembra de você continua guardado." confirmLabel="Apagar" onConfirm={() => void api.delete(`/api/agent/chats/${c.id}`).then(() => { setAsking(false); onGone(); })} />
    </li>
  );
}

interface Known { facts: Array<{ id: string; text: string }>; taught: Array<{ id: string; text: string }>; lessons: Array<{ id: string; text: string }>; studiedAt: string | null; themes: Array<{ theme: string; notes: string[] }> }

function Knows() {
  const { data, problem, busy, run } = useSetting<Known>('/api/agent/memory');
  const [text, setText] = useState('');
  if (problem) return <p className="text-[15px] text-destructive">{problem}</p>;
  if (!data) return <Skeleton className="h-72 rounded-2xl" />;
  return (
    <div className="space-y-7">
      <Panel title="Sobre você" className="space-y-1 p-3">
        {data.facts.length === 0 && <p className="px-2 py-1.5 text-[15px] leading-[21px] text-muted-foreground">Nada ainda. Diga “lembra que…” na conversa, ou escreva aqui.</p>}
        {data.facts.map((f) => (
          <div key={f.id} className="flex items-start gap-2 pl-2">
            <p className="min-w-0 flex-1 py-2 text-[15px] leading-[21px]">{f.text}</p>
            <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={`Esquecer: ${f.text}`} onClick={() => void run(() => api.delete<Known>(`/api/agent/memory?id=${f.id}`), 'Esqueci')}><Trash2 /></Button>
          </div>
        ))}
        <form className="flex gap-2 pt-1" onSubmit={(e) => { e.preventDefault(); void run(() => api.post<Known>('/api/agent/memory', { text: text.trim() }), 'Vou lembrar').then((ok) => ok && setText('')); }}>
          <Input value={text} maxLength={300} onChange={(e) => setText(e.target.value)} aria-label="Algo para o Lumi lembrar" placeholder="Ex.: não gosto de legenda amarela" />
          <Button type="submit" variant="secondary" className="h-12" disabled={busy || text.trim().length < 3}>Lembrar</Button>
        </form>
      </Panel>
      <Panel title="O que você me corrigiu" className="space-y-1 p-3">
        {data.taught.length === 0 && <p className="px-2 py-1.5 text-[15px] leading-[21px] text-muted-foreground">Nada ainda. Quando eu errar, diga o certo na conversa: eu guardo aqui e não repito.</p>}
        {data.taught.map((f) => (
          <div key={f.id} className="flex items-start gap-2 pl-2">
            <p className="min-w-0 flex-1 py-2 text-[15px] leading-[21px]">{f.text}</p>
            <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={`Esquecer: ${f.text}`} onClick={() => void run(() => api.delete<Known>(`/api/agent/memory?id=${f.id}`), 'Esqueci')}><Trash2 /></Button>
          </div>
        ))}
      </Panel>
      <Panel title="Lições do seu canal" className="space-y-3" trailing={<Button variant="ghost" size="sm" loading={busy} onClick={() => void run(() => api.post<Known>('/api/agent/memory', { study: true }), 'Estudei seus vídeos de novo')}><RefreshCw /> Estudar agora</Button>}>
        {data.lessons.length === 0 ? <p className="text-[15px] leading-[21px] text-muted-foreground">Ainda faltam vídeos com métricas para eu tirar lições.</p>
          : <ul className="list-disc space-y-2 pl-5 text-[15px] leading-[21px] marker:text-primary">{data.lessons.map((l) => <li key={l.id}>{l.text}</li>)}</ul>}
        {data.studiedAt && <p className="text-[13px] text-foreground/50">Estudado {formatRelativeTime(data.studiedAt)}. Repito todo dia.</p>}
      </Panel>
      <Panel title={`Estudo, ${data.themes.reduce((n, t) => n + t.notes.length, 0)} fichas`} className="p-2.5">
        {data.themes.map((t) => (
          <details key={t.theme} className="group rounded-xl">
            <summary className="press flex cursor-pointer list-none items-center gap-3 rounded-xl px-2.5 py-3 text-[15px] font-medium hover:bg-foreground/[0.05]">{t.theme}<span className="ml-auto text-[13px] font-normal text-foreground/50">{t.notes.length}</span></summary>
            <ul className="space-y-1.5 px-2.5 pb-3 text-[14px] leading-5 text-muted-foreground">{t.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </details>
        ))}
      </Panel>
    </div>
  );
}
