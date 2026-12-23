'use client';

/**
 * "Edit in Premiere Pro": downloads the clip as a layered editor package
 * (services/editor-package.ts). Building it renders the framed and caption
 * layers, which takes a minute or two, so the button shows that it is working
 * rather than leaving a download link that seems to do nothing.
 *
 * Beside it, the way back: the sequence exported from Premiere as Final Cut
 * Pro XML, uploaded, makes the clip match the edit (services/premiere-import).
 */
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';

/** The app's mark: a purple rounded square with "Pr", as Premiere's icon reads. */
export function PremiereMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-grid size-4 shrink-0 place-items-center rounded-[4px] border border-[#9999ff] bg-[#00005b] text-[8px] font-bold leading-none text-[#9999ff]',
        className,
      )}
    >
      Pr
    </span>
  );
}

function filenameOf(res: Response, fallback: string): string {
  const header = res.headers.get('content-disposition') ?? '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) return decodeURIComponent(star[1]);
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? decodeURIComponent(plain[1]) : fallback;
}

export function PremiereButton({
  clipId,
  size = 'sm',
  className,
  label = 'Premiere Pro',
  onImported,
}: {
  clipId: string;
  size?: 'sm' | 'default';
  className?: string;
  label?: string;
  /** The clip changed from an imported edit: reload it. */
  onImported?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const importXml = async (file: File) => {
    setImporting(true);
    const id = toast.loading('Lendo a edição do Premiere Pro…');
    try {
      const res = await fetch(`/api/clips/${clipId}/timeline`, {
        method: 'POST',
        headers: { 'content-type': 'application/xml' },
        body: await file.text(),
      });
      const body = (await res.json().catch(() => null)) as
        | { error?: { message?: string }; summary?: { cuts: number; zoomKeys: number; durationSec: number } }
        | null;
      if (!res.ok || !body?.summary) throw new Error(body?.error?.message ?? `Não deu para ler a edição (${res.status}).`);
      const { cuts, zoomKeys, durationSec } = body.summary;
      toast.success(
        `Clipe atualizado pelo Premiere: ${durationSec.toFixed(1)} s, ${cuts} ${cuts === 1 ? 'corte' : 'cortes'}${zoomKeys ? `, ${zoomKeys} pontos de zoom` : ''}. A IA aprende com esta edição.`,
        { id },
      );
      onImported?.();
    } catch (err) {
      toast.error((err as Error).message, { id });
    } finally {
      setImporting(false);
      if (input.current) input.current.value = '';
    }
  };

  const download = async () => {
    setBusy(true);
    const id = toast.loading('Montando o pacote do Premiere Pro (camadas, legendas)…');
    try {
      const res = await fetch(`/api/clips/${clipId}/timeline?format=package`);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `Não deu para montar o pacote (${res.status}).`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filenameOf(res, 'clip.zip');
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      toast.success('Descompacte e abra o .xml no Premiere Pro (Arquivo > Importar).', { id });
    } catch (err) {
      toast.error((err as Error).message, { id });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn('flex gap-1', className)}>
      <Button
        size={size}
        variant="secondary"
        className="min-w-0 flex-1"
        disabled={busy}
        onClick={() => void download()}
        title="Baixar a linha do tempo em camadas para o Premiere Pro"
      >
        {busy ? <Spinner className="size-4" /> : <PremiereMark />}
        {label}
      </Button>
      <Button
        size={size === 'sm' ? 'icon-sm' : 'icon'}
        variant="secondary"
        className="shrink-0"
        disabled={importing}
        onClick={() => input.current?.click()}
        title="Trazer a edição de volta: no Premiere, Arquivo > Exportar > Final Cut Pro XML, e escolha esse arquivo"
        aria-label="Importar a edição do Premiere Pro"
      >
        {importing ? <Spinner className="size-4" /> : <Upload />}
      </Button>
      <input
        ref={input}
        type="file"
        accept=".xml,application/xml,text/xml"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importXml(f);
        }}
      />
    </div>
  );
}
