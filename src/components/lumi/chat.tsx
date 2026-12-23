'use client';

/** A conversation with Lumi: the same on its own page and in the sheet over any other page. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GraduationCap, ArrowDown, ArrowUp, Check, Copy, Lightbulb, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { Chip } from '@/components/glass';
import { copyText } from '@/lib/client/clipboard';
import type { AgentMessageDto, Step } from '@/lib/agent/cards';
import { cn } from '@/lib/utils';
import { CardView } from './cards';
import { Lumi, type LumiMood } from './lumi';
import { useLumi, type LumiState } from './use-lumi';
import { Words } from './words';

export function LumiChat({ state, chatId, onChat, page, inSheet = false }: { state: LumiState | null; chatId: string | null; onChat: (id: string | null) => void; page?: string; inSheet?: boolean }) {
  const { messages, loading, busy, send, stop, tap } = useLumi(chatId, onChat);
  const [text, setText] = useState('');
  const [think, setThink] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  /** Follow the answer down, unless the reader went up to read. */
  const [below, setBelow] = useState(false);
  const stick = useRef(true);

  const scroller = useCallback(() => (inSheet ? box.current : document.scrollingElement), [inSheet]);
  const down = useCallback((smooth = false) => { const el = scroller(); el?.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); }, [scroller]);
  useEffect(() => {
    const el = scroller();
    const target = inSheet ? box.current : window;
    const read = () => { if (!el) return; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90; setBelow(!stick.current); };
    target?.addEventListener('scroll', read, { passive: true });
    return () => target?.removeEventListener('scroll', read);
  }, [inSheet, scroller, messages.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps -- the box appears with the first message
  useLayoutEffect(() => { if (messages.length && stick.current) down(); }, [messages, down]);
  useLayoutEffect(() => { const el = field.current; if (el) { el.style.height = '0'; el.style.height = `${Math.min(el.scrollHeight, 180)}px`; } }, [text]);

  const go = async (what: string) => {
    const say = what.trim();
    if (!say || busy) return;
    stick.current = true;
    setText('');
    if (!(await send(say, { page, think }))) setText(say);
  };

  const blocked = state && (!state.available || !state.ready);
  const empty = !messages.length && !loading;

  return (
    <div className={cn('@container flex min-h-0 flex-1 flex-col', !inSheet && 'min-h-[calc(100dvh-9rem)] lg:min-h-[calc(100dvh-6rem)]')}>
      <div ref={box} className={cn('min-h-0 flex-1', inSheet && 'overflow-y-auto overscroll-contain px-4')}>
        {empty ? (
          <Welcome state={state} onAsk={(q) => void go(q)} small={inSheet} />
        ) : (
          <div className={cn('mx-auto max-w-[46rem] space-y-7 pb-6', inSheet ? 'pt-2' : 'pt-4')} aria-live="polite" aria-busy={busy}>
            {messages.map((m) => <Message key={m.id} m={m} onTap={(card, action, item) => tap(m, card, action, item)} onFix={() => { setText((t) => t || 'Na verdade, '); field.current?.focus(); }} />)}
          </div>
        )}
      </div>

      <div className={cn('sticky bottom-0 z-10 pt-2', inSheet ? 'px-4 pb-[calc(env(safe-area-inset-bottom)+16px)]' : 'pb-[calc(env(safe-area-inset-bottom)+12px)] lg:pb-4')}>
        <div className="relative mx-auto max-w-[46rem]">
          {below && !empty && (
            <button type="button" onClick={() => { stick.current = true; down(true); }} aria-label="Ir para o fim" className="press glass-float absolute -top-14 left-1/2 grid size-10 -translate-x-1/2 place-items-center rounded-full"><ArrowDown className="size-5" /></button>
          )}
          <form onSubmit={(e) => { e.preventDefault(); void go(text); }} className="glass-float rounded-[26px] p-2 transition-colors focus-within:border-primary/50">
            <textarea
              ref={field}
              value={text}
              rows={1}
              maxLength={4000}
              disabled={Boolean(blocked)}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(text); } }}
              aria-label="Mensagem para o Lumi"
              placeholder={blocked ? 'O Lumi está fora do ar' : 'Pergunte ou peça ao Lumi'}
              className="block w-full resize-none bg-transparent px-3 pb-1.5 pt-2.5 text-[16px] leading-6 text-foreground outline-none ring-0 ring-offset-0 placeholder:text-foreground/40 focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            <div className="flex items-center gap-2">
              <Chip type="button" on={think} onClick={() => setThink(!think)} title="Pensa antes de responder. Demora mais."><Lightbulb /> Pensar mais</Chip>
              <span className="flex-1" />
              {busy ? (
                <button type="button" onClick={stop} aria-label="Parar" className="press grid size-11 place-items-center rounded-full bg-foreground/15"><Square className="size-4 fill-current" /></button>
              ) : (
                <button type="submit" disabled={!text.trim() || Boolean(blocked)} aria-label="Enviar" className="press grid size-11 place-items-center rounded-full bg-primary text-primary-foreground disabled:bg-foreground/10 disabled:text-foreground/40"><ArrowUp className="size-5" strokeWidth={2.4} /></button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

/** What Lumi does while nobody asks anything. */
const LIFE: LumiMood[] = ['happy', 'idle', 'learning', 'idle', 'thinking'];

function Welcome({ state, onAsk, small }: { state: LumiState | null; onAsk: (q: string) => void; small: boolean }) {
  const [at, setAt] = useState(0);
  useEffect(() => { const t = setInterval(() => setAt((n) => (n + 1) % LIFE.length), 7200); return () => clearInterval(t); }, []);
  const life = LIFE[at]!;
  const off = state && (!state.available || !state.ready);
  return (
    <div className={cn('mx-auto flex max-w-[40rem] flex-col items-center text-center', small ? 'pt-6' : 'pt-[6vh]')}>
      <Lumi size={small ? 128 : 176} mood={off ? 'sleeping' : life} />
      <h2 className={cn('mt-5 font-semibold tracking-[-0.02em]', small ? 'text-[24px] leading-8' : 'text-[32px] leading-10')}>{off ? 'O Lumi está dormindo' : 'Oi, eu sou o Lumi'}</h2>
      <p className="mt-2 max-w-[34ch] text-[15px] leading-[22px] text-muted-foreground">{off ? state.why : 'Cuido dos seus números, posts e campanhas, e passo trabalho para o Claude quando precisa.'}</p>
      {!off && state && (
        <ul className={cn('mt-8 grid w-full gap-2.5 pb-6', !small && '@lg:grid-cols-2')}>
          {state.suggestions.slice(0, small ? 4 : 6).map((q) => (
            <li key={q}><button type="button" onClick={() => onAsk(q)} className="glass-link press min-h-[60px] w-full rounded-xl px-4 py-3 text-left text-[15px] leading-[21px]">{q}</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Steps where it reads: its study, or a lesson from the owner. */
const LEARNING = new Set(['consultar_estudo', 'lembrar', 'aprender']);

function Message({ m, onTap, onFix }: { m: AgentMessageDto; onFix: () => void; onTap: (card: number, action: 'yes' | 'no' | 'check', item?: number) => Promise<void> }) {
  const [copied, setCopied] = useState(false);
  if (m.role === 'user') {
    return <div className="flex justify-end"><p className="max-w-[85%] whitespace-pre-line rounded-[22px] rounded-br-lg bg-primary/20 px-4 py-2.5 text-[15px] leading-[22px] [overflow-wrap:anywhere]">{m.text}</p></div>;
  }
  const running = m.status === 'running';
  const last = m.steps.at(-1);
  const mood = !running ? 'idle' : m.text ? 'talking' : last?.status === 'running' && LEARNING.has(last.tool) ? 'learning' : 'thinking';
  return (
    <article className="flex gap-3">
      <div className={cn('shrink-0 pt-0.5', running && !m.text ? 'w-14' : 'w-9')}>{m.role === 'claude' ? <span className="grid size-9 place-items-center rounded-full bg-foreground/10 text-[15px] font-semibold" aria-hidden>C</span> : <Lumi size={running && !m.text ? 56 : 36} mood={mood} still={!running} />}</div>
      <div className="min-w-0 flex-1 space-y-4">
        <h3 className="sr-only">{m.role === 'claude' ? 'Claude' : 'Lumi'}</h3>
        {m.role === 'claude' && <p className="text-[13px] font-medium text-tint">Resposta do Claude</p>}
        {running && !m.text ? (
          <p className="flex min-h-14 items-center text-[15px] text-muted-foreground">{last?.status === 'running' ? `${last.label}…` : m.steps.length ? 'Juntando tudo…' : 'Pensando…'}</p>
        ) : m.steps.length > 0 && <Steps steps={m.steps} />}
        {m.cards.map((c, i) => <CardView key={i} card={c} onTap={(action, item) => onTap(i, action, item)} />)}
        {m.text && <Words text={m.text} />}
        {m.note && <p className={cn('text-[13px] leading-[18px]', m.status === 'failed' ? 'text-destructive' : 'text-warning')}>{m.note}</p>}
        {m.status === 'stopped' && !m.note && <p className="text-[13px] text-foreground/50">Parei aqui.</p>}
        {!running && m.text && (
          <div className="flex gap-1">
          <button type="button" onClick={() => void copyText(m.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }, () => toast.error('Não consegui copiar.'))} className="press -ml-2 inline-flex h-9 items-center gap-1.5 rounded-full px-2 text-[13px] text-foreground/45 hover:text-foreground">
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? 'Copiado' : 'Copiar'}
          </button>
          {m.role === 'assistant' && <button type="button" onClick={onFix} title="Diga o que está errado e o Lumi aprende" className="press inline-flex h-9 items-center gap-1.5 rounded-full px-2 text-[13px] text-foreground/45 hover:text-foreground"><GraduationCap className="size-3.5" /> Corrigir</button>}
          </div>
        )}
      </div>
    </article>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-1.5">
      {steps.map((s, i) => (
        <li key={i} className="inline-flex items-center gap-1.5 text-[13px] leading-6 text-foreground/50">
          {s.status === 'failed' ? <X className="size-3.5 text-destructive" /> : <Check className="size-3.5 text-tint" />}{s.label}
        </li>
      ))}
    </ul>
  );
}

