'use client';

/**
 * The words on screen, line by line: edit, split, join or delete each. The
 * list follows the playhead, except while a line is being typed in.
 */
import { useEffect, useRef } from 'react';
import { Merge, Plus, Scissors, Trash2 } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { Button } from '@/components/ui/button';
import { Hint } from '@/components/ui/tooltip';
import { cn, formatTimecode } from '@/lib/utils';
import type { CaptionCue } from '@/types';

export function CaptionList({ cues, currentTime, selectedIndex, onSelect, onChangeText, onDelete, onSplit, onMerge, onAdd, onSeek }: {
  cues: CaptionCue[];
  currentTime: number;
  selectedIndex: number | null;
  onSelect: (index: number | null) => void;
  onChangeText: (index: number, text: string) => void;
  onDelete: (index: number) => void;
  onSplit: (index: number) => void;
  onMerge: (index: number) => void;
  onAdd: () => void;
  onSeek: (time: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const typing = useRef(false);
  const active = cues.findIndex((c) => currentTime >= c.start && currentTime < c.end);

  // scrollIntoView would move the whole page as well; this moves only the list.
  useEffect(() => {
    if (active < 0 || typing.current) return;
    const box = list.current;
    const line = box?.querySelector<HTMLElement>(`[data-cue-index="${active}"]`);
    if (!box || !line) return;
    const top = line.offsetTop - box.offsetTop;
    const bottom = top + line.offsetHeight;
    if (top < box.scrollTop) box.scrollTo({ top: top - 8, behavior: 'smooth' });
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTo({ top: bottom - box.clientHeight + 8, behavior: 'smooth' });
  }, [active]);

  if (!cues.length) return <div className="glass"><EmptyState title="Nenhuma legenda" description="Adicione uma, ou refaça a partir da fala." action={<Button variant="secondary" onClick={onAdd}><Plus /> Adicionar</Button>} className="py-10" /></div>;
  return (
    <div className="space-y-3">
      <div ref={list} className="glass max-h-[min(60dvh,560px)] space-y-0.5 overflow-y-auto p-2">
        {cues.map((cue, i) => (
          <div key={i} data-cue-index={i} onClick={() => onSelect(i)} className={cn('group rounded-xl px-3 py-2 transition-colors', i === selectedIndex ? 'bg-primary/15' : i === active ? 'bg-foreground/[0.08]' : 'hover:bg-foreground/[0.04]')}>
            <div className="flex min-h-8 items-center gap-1">
              <button type="button" onClick={(e) => { e.stopPropagation(); onSeek(cue.start); }} className="mr-auto rounded-md text-[13px] tabular-nums text-muted-foreground hover:text-tint" title="Ir para esta fala">{formatTimecode(cue.start, 1)}</button>
              <CueButton label="Dividir ao meio" icon={Scissors} onClick={() => onSplit(i)} />
              <CueButton label="Juntar com a próxima" icon={Merge} disabled={i >= cues.length - 1} onClick={() => onMerge(i)} />
              <CueButton label="Apagar" icon={Trash2} onClick={() => onDelete(i)} />
            </div>
            <textarea
              value={cue.text} rows={Math.min(4, Math.max(1, Math.ceil(cue.text.length / 34)))} maxLength={2000} aria-label={`Fala em ${formatTimecode(cue.start, 1)}`}
              onChange={(e) => onChangeText(i, e.target.value)} onFocus={() => { typing.current = true; onSelect(i); }} onBlur={() => { typing.current = false; }}
              className="block w-full resize-none bg-transparent text-[15px] leading-[21px] outline-none"
            />
          </div>
        ))}
      </div>
      <Button variant="secondary" className="w-full" onClick={onAdd}><Plus /> Nova fala aqui</Button>
    </div>
  );
}

function CueButton({ label, icon: Icon, onClick, disabled }: { label: string; icon: React.ComponentType<{ className?: string }>; onClick: () => void; disabled?: boolean }) {
  return (
    <Hint label={label}>
      <button type="button" aria-label={label} disabled={disabled} onClick={(e) => { e.stopPropagation(); onClick(); }} className="press grid size-8 place-items-center rounded-full text-foreground/45 hover:bg-foreground/10 hover:text-foreground disabled:opacity-30">
        <Icon className="size-[15px]" />
      </button>
    </Hint>
  );
}
