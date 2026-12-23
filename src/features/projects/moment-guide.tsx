'use client';

/** The playbook of ideal moments: the name of a clip's kind, and a guide to all of them. */
import { BookOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { MOMENT_KINDS, isMomentKind } from '@/ai/moment-kinds';
import { KIND_WORDS } from '@/lib/words';
import { cn } from '@/lib/utils';

export function MomentKindBadge({ kind, className }: { kind: string | null | undefined; className?: string }) {
  if (!isMomentKind(kind)) return null;
  return (
    <span className={cn('w-fit rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-[12px] font-medium leading-5 text-muted-foreground', className)} title={KIND_WORDS[kind].ideal}>
      {KIND_WORDS[kind].label}
    </span>
  );
}

/** Why a clip of this kind works and how it is framed, for the editor. */
export function MomentKindExplainer({ kind }: { kind: string | null | undefined }) {
  if (!isMomentKind(kind)) return null;
  const p = KIND_WORDS[kind];
  return (
    <div className="well space-y-2 p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[15px] font-semibold">{p.label}</p>
        <MomentGuideDialog trigger={<Button variant="link" size="sm" className="h-auto px-0">Ver todos</Button>} />
      </div>
      <p className="text-[13px] leading-[18px]">{p.ideal}</p>
      <dl className="space-y-1.5 text-[13px] leading-[18px] text-muted-foreground">
        <div><dt className="inline font-medium text-foreground">Enquadre assim: </dt><dd className="inline">{p.framing}</dd></div>
        <div><dt className="inline font-medium text-foreground">Não confunda com: </dt><dd className="inline">{p.avoid}</dd></div>
      </dl>
    </div>
  );
}

export function MomentGuideDialog({ trigger }: { trigger?: React.ReactNode }) {
  return (
    <Dialog>
      <DialogTrigger asChild>{trigger ?? <Button variant="outline" size="sm"><BookOpen /> Momentos ideais</Button>}</DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Momentos ideais para cortar</DialogTitle>
          <DialogDescription>Todo clipe bom é um destes. A IA julga por esta lista e diz qual tipo viu.</DialogDescription>
        </DialogHeader>
        <ul className="-mr-2 max-h-[65vh] space-y-3 overflow-y-auto pr-2">
          {MOMENT_KINDS.map((k) => {
            const p = KIND_WORDS[k];
            return (
              <li key={k} className="well space-y-2 p-[18px]">
                <p className="text-[17px] font-semibold">{p.label}</p>
                <p className="text-[15px] leading-[21px]">{p.ideal}</p>
                <dl className="grid gap-x-3 gap-y-1 text-[13px] leading-[18px] text-muted-foreground sm:grid-cols-[6.5rem_1fr]">
                  <dt className="font-medium text-foreground">Como achar</dt><dd>{p.cues}</dd>
                  <dt className="font-medium text-foreground">Como enquadrar</dt><dd>{p.framing}</dd>
                  <dt className="font-medium text-foreground">Evite</dt><dd>{p.avoid}</dd>
                </dl>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
