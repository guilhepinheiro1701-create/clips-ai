import Link from 'next/link';
import { Pip } from '@/components/glass';
import { Room } from '@/components/layout/room';
import { Button } from '@/components/ui/button';

export const metadata = { title: 'Página não encontrada' };

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center">
      <Room />
      <div className="flex max-w-sm flex-col items-center">
        <Pip size={72} />
        <h1 className="mt-6 text-[30px] font-semibold leading-9">Esta página não existe</h1>
        <p className="mt-2 text-[15px] leading-[21px] text-muted-foreground">O link pode ser antigo, ou o que estava aqui foi apagado.</p>
        <Button asChild size="lg" className="mt-7"><Link href="/dashboard">Ir para o início</Link></Button>
      </div>
    </main>
  );
}
