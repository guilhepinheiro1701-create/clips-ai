'use client';

/** The markdown Lumi writes (lib/agent/markdown.ts), drawn as elements and never as HTML. While it is written, each new word fades in. */
import Link from 'next/link';
import { Fragment, useMemo, useState } from 'react';
import { Check, Copy, Info, Lightbulb, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { blocks, inline, settled, type Block, type Inline } from '@/lib/agent/markdown';
import { copyText } from '@/lib/client/clipboard';
import { cn } from '@/lib/utils';

/** Words as their own elements, keyed by where they stand: only the new ones are added, so only they move. */
function words(text: string, at: number, live: boolean): React.ReactNode {
  const rows = text.split('\n');
  let from = at;
  return rows.map((row, i) => {
    const start = from;
    from += row.length + 1;
    let k = start;
    return (
      <Fragment key={start}>
        {i > 0 && <br />}
        {live ? row.split(/(?<=\s)(?=\S)/).map((w) => { const key = k; k += w.length; return <span key={key} className="word-in">{w}</span>; }) : row}
      </Fragment>
    );
  });
}

function draw(parts: Inline[], live: boolean): React.ReactNode {
  return parts.map((p) => {
    switch (p.kind) {
      case 'text': return <Fragment key={p.at}>{words(p.text, p.at, live)}</Fragment>;
      case 'bold': return <strong key={p.at} className="font-semibold text-foreground">{draw(p.inside, live)}</strong>;
      case 'soft': return <em key={p.at}>{draw(p.inside, live)}</em>;
      case 'strike': return <s key={p.at} className="text-foreground/50">{draw(p.inside, live)}</s>;
      case 'mark': return <mark key={p.at} className="rounded-[5px] bg-primary/25 px-1 py-px text-foreground">{draw(p.inside, live)}</mark>;
      case 'code': return <code key={p.at} className="rounded-md bg-foreground/10 px-1.5 py-0.5 text-[0.9em]">{p.text}</code>;
      case 'link': return p.href.startsWith('/')
        ? <Link key={p.at} href={p.href} className="text-tint underline underline-offset-4">{p.text}</Link>
        : <a key={p.at} href={p.href} target="_blank" rel="noreferrer" className="break-words text-tint underline underline-offset-4">{p.text}</a>;
    }
  });
}

const CALL = { tip: [Lightbulb, 'bg-primary/[0.13] text-tint'], warn: [TriangleAlert, 'bg-warning/[0.13] text-warning'], info: [Info, 'bg-foreground/[0.07] text-foreground/70'] } as const;

export function CopyButton({ text, label = 'Copiar', className }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={() => void copyText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); }, () => toast.error('Não consegui copiar.'))} className={cn('press inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] text-foreground/55 hover:bg-foreground/10 hover:text-foreground', className)}>
      {done ? <Check className="size-4 text-success" /> : <Copy className="size-4" />} {done ? 'Copiado' : label}
    </button>
  );
}

function One({ b, live }: { b: Block; live: boolean }) {
  const say = (t: string) => draw(inline(t), live);
  switch (b.kind) {
    case 'p': return <p>{say(b.text)}</p>;
    case 'h': return b.level <= 2 ? <h4 className="pt-2 text-[19px] font-semibold leading-7 tracking-[-0.01em] text-foreground">{say(b.text)}</h4> : <h5 className="pt-1 text-[16px] font-semibold leading-6 text-foreground">{say(b.text)}</h5>;
    case 'rule': return <hr className="border-foreground/10" />;
    case 'quote': return <blockquote className="border-l-2 border-primary/60 pl-4 text-foreground/75">{say(b.text)}</blockquote>;
    case 'callout': {
      const [Icon, look] = CALL[b.tone];
      return <div role="note" className={cn('flex gap-3 rounded-2xl px-4 py-3', look)}><Icon className="mt-[3px] size-[18px] shrink-0" aria-hidden /><div className="min-w-0"><p className="text-[13px] font-semibold leading-[22px]">{b.title}</p><p className="text-foreground/90">{say(b.text)}</p></div></div>;
    }
    case 'code': return (
      <figure className="well overflow-hidden">
        <figcaption className="flex items-center justify-between pl-4 pr-1.5 pt-1.5 text-[12px] text-foreground/50"><span>{b.lang}</span><CopyButton text={b.text} /></figcaption>
        <pre className="whitespace-pre-wrap px-4 pb-4 pt-1 font-sans text-[15px] leading-6 [overflow-wrap:anywhere]">{b.text}</pre>
      </figure>
    );
    case 'list': return (
      <ul className="space-y-1.5">
        {b.items.map((it, i) => (
          <li key={i} className="flex gap-2.5" style={it.depth ? { marginLeft: it.depth * 22 } : undefined}>
            {it.done !== undefined
              ? <span role="img" aria-label={it.done ? 'Feito' : 'A fazer'} className={cn('mt-[3px] grid size-[18px] shrink-0 place-items-center rounded-[6px]', it.done ? 'bg-primary text-primary-foreground' : 'shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.3)]')}>{it.done && <Check className="size-3" strokeWidth={3.2} />}</span>
              : it.number ? <span className="min-w-[1.3em] shrink-0 text-right font-medium tabular-nums text-tint">{it.number}</span>
                : <span className={cn('ml-1 mt-[10px] size-[5px] shrink-0 rounded-full', it.depth ? 'shadow-[inset_0_0_0_1.2px_oklch(0.74_0.15_var(--hue))]' : 'bg-primary')} aria-hidden />}
            <span className={cn('min-w-0 flex-1', it.done && 'text-foreground/50 line-through')}>{say(it.text)}</span>
          </li>
        ))}
      </ul>
    );
    case 'table': return (
      <div className="well overflow-x-auto" tabIndex={0} role="group" aria-label="Tabela">
        <table className="w-full text-left text-[14px] leading-5 [overflow-wrap:normal]">
          <thead><tr>{b.head.map((h, i) => <th key={i} scope="col" className={cn('whitespace-nowrap px-4 pb-2 pt-3 text-[13px] font-medium text-foreground/55', b.right[i] && 'text-right')}>{draw(inline(h), false)}</th>)}</tr></thead>
          <tbody>{b.rows.map((r, i) => <tr key={i} className={cn('border-t border-foreground/[0.07]', live && 'word-in')}>{r.map((c, j) => <td key={j} className={cn('min-w-[5.5rem] px-4 py-2.5 align-top', j === 0 && 'font-medium text-foreground', b.right[j] && 'text-right tabular-nums')}>{draw(inline(c), false)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
}

/** `live`: new words fade in. `cut`: the end is still arriving, so half-written marks wait. */
export function Words({ text, live = false, cut = false }: { text: string; live?: boolean; cut?: boolean }) {
  const parts = useMemo(() => blocks(cut ? settled(text) : text), [text, cut]);
  return <div className="space-y-3 text-[15px] leading-[1.6] text-foreground/90 [overflow-wrap:anywhere]">{parts.map((b, i) => <One key={`${i}${b.kind}`} b={b} live={live} />)}</div>;
}
