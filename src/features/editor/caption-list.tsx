'use client';

/**
 * The caption cue list.
 *
 * Editable text, per-cue timing, and split/merge/delete. Rows scroll into view
 * as the playhead moves so the list follows playback without the user chasing
 * it — but only when the user is not actively editing a row.
 */
import { useEffect, useRef } from 'react';
import { Merge, Plus, Scissors, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Hint } from '@/components/ui/tooltip';
import { EmptyState } from '@/components/common/empty-state';
import { cn, formatTimecode } from '@/lib/utils';
import type { CaptionCue } from '@/types';

export function CaptionList({
  cues,
  currentTime,
  selectedIndex,
  onSelect,
  onChangeText,
  onDelete,
  onSplit,
  onMerge,
  onAdd,
  onSeek,
}: {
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
  const listRef = useRef<HTMLDivElement>(null);
  const activeIndex = cues.findIndex((c) => currentTime >= c.start && currentTime < c.end);
  const editingRef = useRef(false);

  // Follow the playhead, unless the user is typing in a cue.
  //
  // `scrollIntoView` would scroll the *page* as well as this list, yanking the
  // whole editor around every time the playhead crosses a cue. Scrolling the
  // container directly keeps the movement local.
  useEffect(() => {
    if (activeIndex < 0 || editingRef.current) return;
    const container = listRef.current;
    const node = container?.querySelector<HTMLElement>(`[data-cue-index="${activeIndex}"]`);
    if (!container || !node) return;

    const nodeTop = node.offsetTop - container.offsetTop;
    const nodeBottom = nodeTop + node.offsetHeight;

    if (nodeTop < container.scrollTop) {
      container.scrollTo({ top: nodeTop - 8, behavior: 'smooth' });
    } else if (nodeBottom > container.scrollTop + container.clientHeight) {
      container.scrollTo({ top: nodeBottom - container.clientHeight + 8, behavior: 'smooth' });
    }
  }, [activeIndex]);

  if (!cues.length) {
    return (
      <EmptyState
        title="No captions"
        description="This clip has no caption cues. Add one, or reset to regenerate them from the transcript."
        action={
          <Button variant="outline" size="sm" onClick={onAdd}>
            <Plus className="size-3.5" />
            Add a cue
          </Button>
        }
        className="py-10"
      />
    );
  }

  return (
    <div className="space-y-2">
      <div ref={listRef} className="max-h-[26rem] space-y-1.5 overflow-y-auto pr-1">
        {cues.map((cue, index) => {
          const isActive = index === activeIndex;
          const isSelected = index === selectedIndex;

          return (
            <div
              key={index}
              data-cue-index={index}
              onClick={() => onSelect(index)}
              className={cn(
                'rounded-lg border p-2.5 transition-colors',
                isSelected
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/25'
                  : isActive
                    ? 'border-primary/40 bg-accent/40'
                    : 'border-border hover:border-primary/30 hover:bg-accent/25',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onSeek(cue.start);
                  }}
                  className="font-mono text-[11px] tabular text-muted-foreground transition-colors hover:text-primary"
                  title="Jump to this cue"
                >
                  {formatTimecode(cue.start, 2)} → {formatTimecode(cue.end, 2)}
                </button>

                <div className="flex items-center gap-0.5">
                  <Hint label="Split this cue in half">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSplit(index);
                      }}
                      aria-label="Split cue"
                    >
                      <Scissors className="size-3" />
                    </Button>
                  </Hint>

                  <Hint label="Merge with the next cue">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={index >= cues.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMerge(index);
                      }}
                      aria-label="Merge with next cue"
                    >
                      <Merge className="size-3" />
                    </Button>
                  </Hint>

                  <Hint label="Delete this cue">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(index);
                      }}
                      aria-label="Delete cue"
                    >
                      <Trash2 className="size-3 text-destructive" />
                    </Button>
                  </Hint>
                </div>
              </div>

              <Textarea
                value={cue.text}
                onChange={(e) => onChangeText(index, e.target.value)}
                onFocus={() => {
                  editingRef.current = true;
                  onSelect(index);
                }}
                onBlur={() => {
                  editingRef.current = false;
                }}
                rows={2}
                maxLength={2000}
                className="mt-1.5 min-h-0 resize-none border-0 bg-transparent p-0 text-sm shadow-none focus-visible:ring-0"
                aria-label={`Caption text at ${formatTimecode(cue.start, 1)}`}
              />
            </div>
          );
        })}
      </div>

      <Button variant="outline" size="sm" className="w-full" onClick={onAdd}>
        <Plus className="size-3.5" />
        Add a cue at the playhead
      </Button>
    </div>
  );
}
