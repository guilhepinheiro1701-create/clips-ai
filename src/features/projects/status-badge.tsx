import { Status, type Tone } from '@/components/glass';

const PROJECT: Record<string, [string, Tone]> = { DRAFT: ['Rascunho', 'quiet'], PROCESSING: ['Processando', 'working'], READY: ['Pronto', 'good'], FAILED: ['Falhou', 'bad'] };
const CLIP: Record<string, [string, Tone]> = { DRAFT: ['Rascunho', 'quiet'], READY: ['Pronto para renderizar', 'accent'], RENDERING: ['Renderizando', 'working'], RENDERED: ['Renderizado', 'good'], FAILED: ['Falhou', 'bad'] };

export function ProjectStatus({ status, className }: { status: string; className?: string }) {
  const [label, tone] = PROJECT[status] ?? PROJECT.DRAFT!;
  return <Status tone={tone} className={className}>{label}</Status>;
}

export function ClipStatus({ status, className }: { status: string; className?: string }) {
  const [label, tone] = CLIP[status] ?? CLIP.DRAFT!;
  return <Status tone={tone} className={className}>{label}</Status>;
}
