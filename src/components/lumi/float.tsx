'use client';

/** Lumi within reach on every page: a button in the corner, and the conversation in a sheet that knows which page it was opened on. */
import { useState } from 'react';
import Link from 'next/link';
import { Maximize2, Plus } from 'lucide-react';
import { HUE, lit } from '@/components/glass/hues';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { LumiChat } from './chat';
import { Lumi } from './lumi';
import { useLumiState } from './use-lumi';

export function LumiFloat({ page, docked }: { page: string; docked: boolean }) {
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Falar com o Lumi"
        style={lit(HUE.lumi)}
        className={cn('press glass-float fixed right-4 z-30 grid size-16 place-items-center rounded-full lg:bottom-6 lg:right-6', docked ? 'bottom-[calc(env(safe-area-inset-bottom)+92px)]' : 'bottom-[calc(env(safe-area-inset-bottom)+16px)]', open && 'invisible')}
      >
        <Lumi size={46} />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" style={lit(HUE.lumi)} className="w-full gap-0 rounded-l-3xl sm:max-w-[480px]">
          <div className="flex items-center gap-1 px-4 pb-2 pr-16 pt-[calc(env(safe-area-inset-top)+14px)]">
            <Lumi size={34} still />
            <SheetTitle className="ml-2 flex-1 text-[18px]">Lumi</SheetTitle>
            <SheetDescription className="sr-only">Conversa com o assistente do ClipForge</SheetDescription>
            {chat && <Button variant="ghost" size="icon-sm" aria-label="Nova conversa" onClick={() => setChat(null)}><Plus /></Button>}
            <Button asChild variant="ghost" size="icon-sm" aria-label="Abrir em tela cheia"><Link href={chat ? `/lumi?chat=${chat}` : '/lumi'} onClick={() => setOpen(false)}><Maximize2 /></Link></Button>
          </div>
          <Inside page={page} chat={chat} onChat={setChat} />
        </SheetContent>
      </Sheet>
    </>
  );
}

function Inside({ page, chat, onChat }: { page: string; chat: string | null; onChat: (id: string | null) => void }) {
  const { state } = useLumiState();
  return <LumiChat state={state} chatId={chat} onChat={onChat} page={page} inSheet />;
}
