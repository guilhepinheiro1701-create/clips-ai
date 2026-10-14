'use client';

/**
 * The playbook of ideal moments, shown to the user: a badge naming each
 * clip's kind, and a guide explaining every kind — what makes it work, how
 * to spot it, how to frame it, and what only looks like it.
 */
import { BookOpen } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { MOMENT_KINDS, PLAYBOOK, isMomentKind } from '@/ai/moment-kinds';
import { cn } from '@/lib/utils';

export function MomentKindBadge({ kind, className }: { kind: string | null | undefined; className?: string }) {
  if (!isMomentKind(kind)) return null;
  return (
    <Badge variant="outline" className={cn('w-fit', className)} title={PLAYBOOK[kind].ideal}>
      {PLAYBOOK[kind].label}
    </Badge>
  );
}

/** Why a clip of this kind works and how it is framed — for the editor. */
export function MomentKindExplainer({ kind }: { kind: string | null | undefined }) {
  if (!isMomentKind(kind)) return null;
  const p = PLAYBOOK[kind];
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">{p.label}</p>
        <MomentGuideDialog trigger={<Button variant="link" size="sm" className="h-auto px-0 text-xs">All ideal moments</Button>} />
      </div>
      <p className="text-xs leading-relaxed">{p.ideal}</p>
      <dl className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
        <div>
          <dt className="inline font-medium text-foreground">Framed so: </dt>
          <dd className="inline">{p.framing}</dd>
        </div>
        <div>
          <dt className="inline font-medium text-foreground">Not to confuse with: </dt>
          <dd className="inline">{p.avoid}</dd>
        </div>
      </dl>
    </div>
  );
}

export function MomentGuideDialog({ trigger }: { trigger?: React.ReactNode }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button variant="outline" size="sm">
            <BookOpen className="size-4" />
            Ideal moments
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Ideal moments to clip</DialogTitle>
          <DialogDescription>
            Every good clip is one of these. The AI judges against this list and names the kind it saw; the stream
            algorithm uses it to name each moment from chat and the streamer&apos;s voice, and to frame it.
          </DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[65vh] pr-3">
          <ul className="space-y-4">
            {MOMENT_KINDS.map((k) => {
              const p = PLAYBOOK[k];
              return (
                <li key={k} className="space-y-1.5 border-b border-border pb-4 last:border-0">
                  <p className="text-sm font-semibold">{p.label}</p>
                  <p className="text-sm leading-relaxed">{p.ideal}</p>
                  <dl className="grid gap-1 text-xs leading-relaxed text-muted-foreground sm:grid-cols-[7rem_1fr]">
                    <dt className="font-medium text-foreground">How to spot it</dt>
                    <dd>{p.cues}</dd>
                    <dt className="font-medium text-foreground">How to frame it</dt>
                    <dd>{p.framing}</dd>
                    <dt className="font-medium text-foreground">Not this</dt>
                    <dd>{p.avoid}</dd>
                  </dl>
                </li>
              );
            })}
          </ul>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
