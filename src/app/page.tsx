import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AudioLines, CalendarDays, Captions, Crop, Gamepad2, Scissors, Sparkles, Trophy } from 'lucide-react';
// Not from the index: that is a client module, and icons cannot cross into one.
import { Gem, Pip } from '@/components/glass/pip';
import { HUE, lit } from '@/components/glass/hues';
import { Logo } from '@/components/layout/logo';
import { Room } from '@/components/layout/room';
import { Button } from '@/components/ui/button';
import { getCurrentUser } from '@/lib/auth';

const WORK = [
  { icon: Sparkles, hue: 285, name: 'Acha os momentos', body: 'Cada trecho ganha uma nota por gancho, final, opinião forte e ação. Ficam os melhores.' },
  { icon: Crop, hue: 190, name: 'Enquadra na vertical', body: 'O corte segue o rosto de quem está falando.' },
  { icon: Captions, hue: 78, name: 'Põe as legendas', body: 'Palavra por palavra, em estilos que você muda.' },
  { icon: Gamepad2, hue: 130, name: 'Separa a facecam', body: 'A câmera fica em cima e o jogo embaixo.' },
  { icon: Scissors, hue: 28, name: 'Corta as pausas', body: 'Os silêncios entre as frases somem.' },
  { icon: AudioLines, hue: 252, name: 'Nivela o áudio', body: 'Todo clipe toca no mesmo volume, com a voz limpa.' },
  { icon: CalendarDays, hue: 165, name: 'Posta por você', body: 'YouTube, TikTok, Instagram e Facebook, na hora marcada.' },
  { icon: Trophy, hue: 85, name: 'Acompanha a Viewx', body: 'Rankings, previsões e quais campanhas valem a pena.' },
];

export default async function LandingPage() {
  // Signed-in users have no use for this page.
  if (await getCurrentUser()) redirect('/dashboard');

  return (
    <div style={lit(HUE.home)} className="relative isolate min-h-dvh">
      <Room />
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Logo />
        <Button asChild variant="outline"><Link href="/login">Entrar</Link></Button>
      </header>
      <main className="mx-auto max-w-6xl px-5 pb-20 sm:px-8">
        <section className="flex flex-col items-center pb-20 pt-14 text-center sm:pb-28 sm:pt-24">
          <Pip size={112} />
          <h1 className="mt-9 max-w-[15ch] text-balance text-[44px] font-semibold leading-[1.04] tracking-[-0.04em] sm:text-[72px]">Vídeos longos viram clipes</h1>
          <p className="mt-6 max-w-[46ch] text-balance text-[17px] leading-[27px] text-muted-foreground sm:text-[19px] sm:leading-[30px]">
            Mande um podcast, uma live ou um link. O ClipForge escolhe os melhores momentos e entrega cada um pronto para postar.
          </p>
          <Button asChild size="lg" className="mt-10 px-9"><Link href="/signup">Criar conta</Link></Button>
        </section>
        <section aria-labelledby="work">
          <h2 id="work" className="section-title mb-3">O que ele faz</h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {WORK.map((w) => (
              <li key={w.name} className="glass flex flex-col items-center px-5 py-7 text-center">
                <Gem icon={w.icon} hue={w.hue} size={56} />
                <p className="mt-4 text-[17px] font-medium leading-[23px]">{w.name}</p>
                <p className="mt-1.5 text-[15px] leading-[21px] text-muted-foreground">{w.body}</p>
              </li>
            ))}
          </ul>
        </section>
        <p className="mt-14 text-center text-[13px] text-foreground/50">Roda no seu próprio servidor. Os vídeos ficam com você.</p>
      </main>
    </div>
  );
}
