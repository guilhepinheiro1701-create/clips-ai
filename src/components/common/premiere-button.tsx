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
import { Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The app's mark: a purple rounded square with "Pr", as Premiere's icon reads. */
export function PremiereMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-grid size-4 shrink-0 place-items-center rounded-[3px] border border-[#9999ff] bg-[#00005b] text-[8px] font-bold leading-none text-[#9999ff]',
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
    const id = toast.loading('Reading the edit from Premiere Pro…');
    try {
      const res = await fetch(`/api/clips/${clipId}/timeline`, {
        method: 'POST',
        headers: { 'content-type': 'application/xml' },
        body: await file.text(),
      });
      const body = (await res.json().catch(() => null)) as
        | { error?: { message?: string }; summary?: { cuts: number; zoomKeys: number; durationSec: number } }
        | null;
      if (!res.ok || !body?.summary) throw new Error(body?.error?.message ?? `The edit could not be read (${res.status}).`);
      const { cuts, zoomKeys, durationSec } = body.summary;
      toast.success(
        `Clip updated from Premiere: ${durationSec.toFixed(1)}s, ${cuts} cut${cuts === 1 ? '' : 's'}${zoomKeys ? `, ${zoomKeys} zoom keyframes` : ''}. The AI learns from this edit.`,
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
    const id = toast.loading('Building the Premiere Pro package (layers, captions)…');
    try {
      const res = await fetch(`/api/clips/${clipId}/timeline?format=package`);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `The package could not be built (${res.status}).`);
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
      toast.success('Unzip it and open the .xml in Premiere Pro (File > Import).', { id });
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
        variant="outline"
        className="flex-1 gap-1.5 border-[#9999ff]/40 hover:border-[#9999ff]/80"
        disabled={busy}
        onClick={() => void download()}
        title="Download a layered timeline for Premiere Pro"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <PremiereMark />}
        {label}
      </Button>
      <Button
        size={size === 'sm' ? 'icon-sm' : 'icon'}
        variant="outline"
        className="border-[#9999ff]/40 hover:border-[#9999ff]/80"
        disabled={importing}
        onClick={() => input.current?.click()}
        title="Import the edit back: in Premiere, File > Export > Final Cut Pro XML, then pick that file"
        aria-label="Import the edit from Premiere Pro"
      >
        {importing ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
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
