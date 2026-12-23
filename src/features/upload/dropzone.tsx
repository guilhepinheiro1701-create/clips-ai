'use client';

/**
 * Drag-and-drop file picker.
 *
 * Uses a drag counter rather than a boolean: dragenter/dragleave fire for every
 * child element, so a naive boolean flickers as the cursor moves over the
 * zone's contents.
 */
import { useCallback, useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { motion } from 'motion/react';
import { Gem } from '@/components/glass';
import { cn, formatBytes } from '@/lib/utils';

export const ACCEPTED_EXTENSIONS = ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'];

export function Dropzone({
  onFile,
  maxBytes,
  disabled,
  className,
}: {
  onFile: (file: File) => void;
  /** null = no limit. */
  maxBytes: number | null;
  disabled?: boolean;
  className?: string;
}) {
  const [dragging, setDragging] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const dragCounter = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const validate = useCallback(
    (file: File): string | null => {
      const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
      if (!ACCEPTED_EXTENSIONS.includes(ext)) {
        return `Arquivo ${ext} não serve. Use ${ACCEPTED_EXTENSIONS.join(', ')}.`;
      }
      if (file.size === 0) return 'Esse arquivo está vazio.';
      if (maxBytes !== null && file.size > maxBytes) {
        return `Esse arquivo tem ${formatBytes(file.size)}, acima do limite de ${formatBytes(maxBytes)} definido no .env (UPLOAD_LIMIT_BYTES).`;
      }
      return null;
    },
    [maxBytes],
  );

  const handleFile = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      const problem = validate(file);
      if (problem) {
        setLocalError(problem);
        return;
      }
      setLocalError(null);
      onFile(file);
    },
    [onFile, validate],
  );

  return (
    <div className={className}>
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        aria-label="Enviar um vídeo"
        onClick={() => !disabled && inputRef.current?.click()}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragEnter={(e) => {
          e.preventDefault();
          if (disabled) return;
          dragCounter.current++;
          setDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          dragCounter.current--;
          if (dragCounter.current <= 0) {
            dragCounter.current = 0;
            setDragging(false);
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) e.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={(e) => {
          e.preventDefault();
          dragCounter.current = 0;
          setDragging(false);
          if (disabled) return;
          handleFile(e.dataTransfer.files?.[0]);
        }}
        className={cn(
          'glass relative flex flex-col items-center justify-center px-6 py-16 text-center outline-none transition-[background-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring',
          disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-foreground/[0.04]',
          dragging && 'bg-primary/10 shadow-[inset_0_0_0_2px_oklch(0.74_0.15_var(--hue))]',
        )}
      >
        <motion.span animate={dragging ? { y: -8, scale: 1.1 } : { y: 0, scale: 1 }} transition={{ type: 'spring', bounce: 0.4, duration: 0.5 }}><Gem icon={ArrowUp} size={72} /></motion.span>
        <p className="mt-5 text-[22px] font-semibold leading-7">{dragging ? 'Pode soltar' : 'Solte o vídeo aqui'}</p>
        <p className="mt-1 text-[15px] text-muted-foreground">ou toque para escolher</p>
        <p className="mt-5 text-[13px] text-foreground/50">MP4, MOV, MKV, WebM, AVI{maxBytes !== null ? `, até ${formatBytes(maxBytes)}` : ''}</p>

        <input
          ref={inputRef}
          type="file"
          className="sr-only"
          accept={`video/*,${ACCEPTED_EXTENSIONS.join(',')}`}
          disabled={disabled}
          onChange={(e) => {
            handleFile(e.target.files?.[0]);
            // Reset so re-picking the same file fires onChange again.
            e.target.value = '';
          }}
        />
      </div>

      {localError && (
        <p role="alert" className="mt-3 rounded-xl bg-destructive/10 px-4 py-3 text-[15px] text-destructive">
          {localError}
        </p>
      )}
    </div>
  );
}
