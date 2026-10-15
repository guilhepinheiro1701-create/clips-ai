'use client';

/**
 * Drag-and-drop file picker.
 *
 * Uses a drag counter rather than a boolean: dragenter/dragleave fire for every
 * child element, so a naive boolean flickers as the cursor moves over the
 * zone's contents.
 */
import { motion } from 'motion/react';
import { DotPattern } from '@/components/magicui/dot-pattern';
import { BorderBeam } from '@/components/magicui/border-beam';
import { useCallback, useRef, useState } from 'react';
import { FileVideo, UploadCloud } from 'lucide-react';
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
        return `"${ext}" is not supported. Use ${ACCEPTED_EXTENSIONS.join(', ')}.`;
      }
      if (file.size === 0) return 'That file is empty.';
      if (maxBytes !== null && file.size > maxBytes) {
        return `That file is ${formatBytes(file.size)} — above the ${formatBytes(maxBytes)} limit set in .env (UPLOAD_LIMIT_BYTES).`;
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
        aria-label="Upload a video"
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
          'group relative flex flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed px-6 py-14 text-center transition-all',
          disabled
            ? 'cursor-not-allowed border-border bg-muted/30 opacity-60'
            : 'cursor-pointer border-border bg-card/40 hover:border-primary/50 hover:bg-accent/30',
          dragging && 'scale-[1.01] border-primary bg-primary/5 shadow-lg shadow-primary/10',
        )}
      >
        <DotPattern
          className={cn(
            'rounded-xl transition-opacity duration-300 [mask-image:radial-gradient(260px_circle_at_center,white,transparent)]',
            dragging ? 'text-primary/40 opacity-100' : 'text-muted-foreground/25 opacity-70',
          )}
        />
        {dragging && <BorderBeam size={120} duration={3} colorFrom="hsl(var(--foreground))" colorTo="hsl(var(--muted-foreground) / 0.4)" />}

        <motion.span
          className={cn(
            'relative grid size-14 place-items-center rounded-2xl shadow-sm transition-colors',
            dragging ? 'bg-primary text-primary-foreground shadow-primary/30' : 'bg-muted text-muted-foreground group-hover:text-primary',
          )}
          animate={dragging ? { y: -6, scale: 1.08 } : { y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 18 }}
        >
          {dragging ? <FileVideo className="size-6" /> : <UploadCloud className="size-6" />}
        </motion.span>

        <p className="relative mt-4 text-base font-medium">
          {dragging ? 'Drop to upload' : 'Drag and drop your video'}
        </p>
        <p className="relative mt-1 text-sm text-muted-foreground">
          or <span className="font-medium text-primary">browse your files</span>
        </p>
        <p className="relative mt-4 text-xs text-muted-foreground">
          MP4, MOV, MKV, WebM, AVI{maxBytes !== null ? ` · up to ${formatBytes(maxBytes)}` : ''}
        </p>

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
        <p role="alert" className="mt-3 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {localError}
        </p>
      )}
    </div>
  );
}
