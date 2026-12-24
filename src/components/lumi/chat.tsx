'use client';

/** A conversation with Lumi, in its own section (features/lumi). */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronRight, GraduationCap, Lightbulb, Square, X } from 'lucide-react';
import { Chip } from '@/components/glass';
import type { AgentMessageDto, Step } from '@/lib/agent/cards';
import { cn } from '@/lib/utils';
import { CardView } from './cards';
import { Say } from './drawings';
import { Lumi, type LumiMood } from './lumi';
import { useLumi, type LumiState } from './use-lumi';
import { useReveal } from './use-reveal';
import { CopyButton, Words } from './words';

export function LumiChat({ state, chatId, onChat }: { state: LumiState | null; chatId: string | null; onChat: (id: string | null) => void }) {
  const { messages, loading, busy, send, stop, tap } = useLumi(chatId, onChat);
  const [text, setText] = useState('');
  const [think, setThink] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  /** Follow the answer down, unless the reader went up to read. */
  const [below, setBelow] = useState(false);
  const stick = useRef(true);

  const down = useCallback((smooth = false) => { const el = document.scrollingElement; el?.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); }, []);
  useEffect(() => {
    const el = document.scrollingElement!;
    let last = el.scrollTop;
    // Only the reader's own move up lets go of the end; the page growing under it does not.
    const read = () => {
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (gap < 90) stick.current = true;
      else if (el.scrollTop < last - 2) stick.current = false;
      last = el.scrollTop;
      setBelow(!stick.current && gap >= 90);
    };
    window.addEventListener('scroll', read, { passive: true });
    return () => window.removeEventListener('scroll', read);
  }, []);
  const talking = messages.length > 0;
  useLayoutEffect(() => {
    if (!talking || !box.current) return;
    down();
    const grown = new ResizeObserver(() => { if (stick.current) down(); });
    grown.observe(box.current);
    return () => grown.disconnect();
  }, [talking, down]);
  useLayoutEffect(() => { const el = field.current; if (el) { el.style.height = '0'; el.style.height = `${Math.min(el.scrollHeight, 180)}px`; } }, [text]);

  const go = async (what: string) => {
    const say = what.trim();
    if (!say || busy) return;
    stick.current = true;
    setText('');
    if (!(await send(say, { think }))) setText(say);
  };

  const blocked = state && (!state.available || !state.ready);
  const empty = !messages.length && !loading;

  return (
    <div className="@container flex min-h-[calc(100dvh-13.5rem)] flex-1 flex-col lg:min-h-[calc(100dvh-9rem)]">
      <div ref={box} className="flex-1">
        {empty ? (
          <Welcome state={state} onAsk={(q) => void go(q)} />
        ) : (
          <div className="mx-auto max-w-[46rem] space-y-7 pb-6 pt-4" aria-live="polite" aria-busy={busy}>
            <Say.Provider value={busy || blocked ? null : (what) => void go(what)}>
            {messages.map((m) => <Message key={m.id} m={m} onTap={(card, action, item) => tap(m, card, action, item)} onFix={() => { setText((t) => t || 'Na verdade, '); field.current?.focus(); }} />)}
            </Say.Provider>
          </div>
        )}
      </div>

      <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+92px)] z-10 pt-2 lg:bottom-6">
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

function Welcome({ state, onAsk }: { state: LumiState | null; onAsk: (q: string) => void }) {
  const [at, setAt] = useState(0);
  useEffect(() => { const t = setInterval(() => setAt((n) => (n + 1) % LIFE.length), 7200); return () => clearInterval(t); }, []);
  const life = LIFE[at]!;
  const off = state && (!state.available || !state.ready);
  return (
    <div className="mx-auto flex max-w-[40rem] flex-col items-center pt-[5vh] text-center">
      <Lumi size={160} mood={off ? 'sleeping' : life} />
      <h2 className="mt-5 text-[28px] font-semibold leading-9 tracking-[-0.02em] sm:text-[32px] sm:leading-10">{off ? 'O Lumi está dormindo' : 'Oi, eu sou o Lumi'}</h2>
      <p className="mt-2 max-w-[34ch] text-[15px] leading-[22px] text-muted-foreground">{off ? state.why : 'Cuido dos seus números, posts e campanhas, e passo trabalho para o Claude quando precisa.'}</p>
      {!off && state && (
        <ul className="mt-8 grid w-full gap-2.5 pb-6 @lg:grid-cols-2">
          {state.suggestions.slice(0, 6).map((q) => (
            <li key={q}><button type="button" onClick={() => onAsk(q)} className="glass-link press min-h-[60px] w-full rounded-xl px-4 py-3 text-left text-[15px] leading-[21px]">{q}</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Steps where it reads: its study, or a lesson from the owner. */
const LEARNING = new Set(['consultar_estudo', 'lembrar', 'aprender']);

/** The answer in the order it is read: words, and each card where it was put. Older answers have no places, and open with their cards. */
type Part = { key: string; text: string; end: boolean } | { key: string; card: number };
function partsOf(m: AgentMessageDto, shown: number): Part[] {
  const out: Part[] = [];
  let from = 0;
  const say = (to: number, end: boolean) => { const text = m.text.slice(from, Math.min(to, shown)); if (text.trim()) out.push({ key: `t${from}`, text, end }); from = to; };
  m.cards.map((c, card) => ({ card, at: Math.min(c.at ?? 0, m.text.length) })).sort((a, b) => a.at - b.at || a.card - b.card).forEach(({ card, at }) => {
    if (at > shown) return;
    if (at > from) say(at, false);
    out.push({ key: `c${card}`, card });
  });
  say(m.text.length, true);
  return out;
}

function Message({ m, onTap, onFix }: { m: AgentMessageDto; onFix: () => void; onTap: (card: number, action: 'yes' | 'no' | 'check', item?: number) => Promise<void> }) {
  const running = m.status === 'running';
  const { shown, writing } = useReveal(m.text, running);
  /** Seen while it was being written: its words move. An older answer just stands there. */
  const [live, setLive] = useState(running);
  useEffect(() => { if (!running && !writing && live) { const t = setTimeout(() => setLive(false), 600); return () => clearTimeout(t); } }, [running, writing, live]);
  const parts = useMemo(() => partsOf(m, shown), [m, shown]);
  if (m.role === 'user') {
    return <div className="flex justify-end"><p className="max-w-[85%] whitespace-pre-line rounded-[22px] rounded-br-lg bg-primary/20 px-4 py-2.5 text-[15px] leading-[22px] [overflow-wrap:anywhere]">{m.text}</p></div>;
  }
  const open = running || writing;
  const last = m.steps.at(-1);
  const mood = !open ? 'idle' : writing || (m.text && !m.doing) ? 'talking' : last?.status === 'running' && LEARNING.has(last.tool) ? 'learning' : 'thinking';
  return (
    <article className="flex flex-col gap-2 @lg:flex-row @lg:gap-3">
      <div className="w-9 shrink-0 pt-0.5">{m.role === 'claude' ? <span className="grid size-9 place-items-center rounded-full bg-foreground/10 text-[15px] font-semibold" aria-hidden>C</span> : <Lumi size={36} mood={mood} still={!open} />}</div>
      <div className="w-full min-w-0 flex-1 space-y-4">
        <h3 className="sr-only">{m.role === 'claude' ? 'Claude' : 'Lumi'}</h3>
        {m.role === 'claude' && <p className="text-[13px] font-medium text-tint">Resposta do Claude</p>}
        {!running && m.steps.length > 0 && <Steps steps={m.steps} />}
        {parts.map((p) => ('card' in p
          ? <CardView key={p.key} card={m.cards[p.card]!} onTap={(action, item) => onTap(p.card, action, item)} />
          : <Words key={p.key} text={p.text} live={live} cut={open && p.end} />))}
        {running && !writing && <Doing words={m.doing ?? (m.text ? 'Escrevendo' : 'Pensando')} first={!m.text} />}
        {m.note && !open && <p className={cn('text-[13px] leading-[18px]', m.status === 'failed' ? 'text-destructive' : 'text-warning')}>{m.note}</p>}
        {m.status === 'stopped' && !m.note && <p className="text-[13px] text-foreground/50">Parei aqui.</p>}
        {!open && m.text && (
          <div className="-ml-3 !mt-2 flex gap-1">
            <CopyButton text={m.text} />
            {m.role === 'assistant' && <button type="button" onClick={onFix} title="Diga o que está errado e o Lumi aprende" className="press inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] text-foreground/55 hover:bg-foreground/10 hover:text-foreground"><GraduationCap className="size-4" /> Corrigir</button>}
          </div>
        )}
      </div>
    </article>
  );
}

/** What it is doing at this moment, and nothing else. */
function Doing({ words, first }: { words: string; first: boolean }) {
  return <p role="status" className={cn('text-[15px] leading-6', first && 'flex min-h-10 items-center')}><span key={words} className="shine">{words}…</span></p>;
}

/** What was done for this answer, folded into one line once it is over. */
function Steps({ steps }: { steps: Step[] }) {
  const each = steps.filter((s, i) => steps.findIndex((x) => x.label === s.label && x.status === s.status) === i);
  const good = each.filter((s) => s.status !== 'failed');
  const line = each.length === 1 ? each[0]!.label : good.length ? `${good[0]!.label}${each.length > 1 ? ` e mais ${each.length - 1}` : ''}` : 'Não consegui ler tudo';
  if (each.length === 1) return <p className="flex min-h-9 items-center gap-1.5 text-[13px] text-foreground/50"><StepIcon s={each[0]!} />{line}</p>;
  return (
    <details className="group">
      <summary className="press inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 text-[13px] text-foreground/50 hover:text-foreground/80"><StepIcon s={good[0] ?? each[0]!} />{line}<ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden /></summary>
      <ul className="space-y-1 pb-1">{each.map((s, i) => <li key={i} className="flex items-center gap-1.5 text-[13px] leading-5 text-foreground/60"><StepIcon s={s} />{s.label}</li>)}</ul>
    </details>
  );
}
const StepIcon = ({ s }: { s: Step }) => (s.status === 'failed' ? <X className="size-3.5 shrink-0 text-destructive" aria-label="Falhou" /> : <Check className="size-3.5 shrink-0 text-tint" aria-hidden />);
