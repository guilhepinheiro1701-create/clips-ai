/** The little markdown Lumi writes: paragraphs, lists, bold, code and links. Drawn as elements, never as HTML. */
import Link from 'next/link';
import { Fragment } from 'react';

const INLINE = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)|(https?:\/\/[^\s)]+)|\*(?!\s)([^*\n]+?)\*/g;

function inline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const [whole, bold, code, name, href, bare, soft] = m;
    const link = href ?? bare;
    out.push(
      bold ? <strong key={m.index} className="font-semibold text-foreground">{inline(bold)}</strong>
        : code ? <code key={m.index} className="rounded-md bg-foreground/10 px-1.5 py-0.5 text-[0.9em]">{code}</code>
          : link ? (link.startsWith('/') ? <Link key={m.index} href={link} className="text-tint underline underline-offset-4">{name}</Link> : <a key={m.index} href={link} target="_blank" rel="noreferrer" className="break-words text-tint underline underline-offset-4">{name ?? bare}</a>)
            : <em key={m.index}>{soft}</em>,
    );
    at = m.index + whole.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

type Block = { kind: 'p' | 'h' | 'ul' | 'ol'; lines: string[] };

export function blocks(text: string): Block[] {
  const out: Block[] = [];
  let open: Block | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const item = /^\s*(?:([-*•])|(\d+)[.)])\s+(.+)$/.exec(line);
    const head = /^#{1,6}\s+(.+)$/.exec(line);
    if (!line.trim() || /^\s*([-*_])\1{2,}\s*$/.test(line)) { if (open?.kind === 'p') open = null; continue; }
    const kind = item ? (item[1] ? 'ul' : 'ol') : head ? 'h' : 'p';
    const words = item ? item[3]! : head ? head[1]! : line.trim();
    // A line under a list item belongs to it.
    if (kind === 'p' && /^\s{2,}/.test(raw) && open && open.kind !== 'p') { open.lines[open.lines.length - 1] += `\n${words}`; continue; }
    if (open && open.kind === kind && kind !== 'h') open.lines.push(words);
    else { open = { kind, lines: [words] }; out.push(open); }
  }
  return out;
}

const broken = (text: string) => text.split('\n').map((l, i) => <Fragment key={i}>{i > 0 && <br />}{inline(l)}</Fragment>);

export function Words({ text }: { text: string }) {
  return (
    <div className="space-y-3 text-[15px] leading-[1.6] text-foreground/90 [overflow-wrap:anywhere]">
      {blocks(text).map((b, i) =>
        b.kind === 'ul' ? <ul key={i} className="list-disc space-y-1.5 pl-5 marker:text-primary">{b.lines.map((l, j) => <li key={j}>{broken(l)}</li>)}</ul>
          : b.kind === 'ol' ? <ol key={i} className="list-decimal space-y-1.5 pl-5 marker:text-tint">{b.lines.map((l, j) => <li key={j}>{broken(l)}</li>)}</ol>
            : b.kind === 'h' ? <p key={i} className="font-semibold text-foreground">{inline(b.lines[0]!)}</p>
              : <p key={i}>{broken(b.lines.join('\n'))}</p>,
      )}
    </div>
  );
}
