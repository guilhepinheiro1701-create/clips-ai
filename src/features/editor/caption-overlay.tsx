'use client';

/**
 * The browser-side caption renderer.
 *
 * Compiles the same CaptionStyleConfig the ASS renderer uses into CSS, so what
 * the editor shows is what ffmpeg burns in. The numbers are expressed relative
 * to the output canvas height and scaled to the preview box, which is why a
 * 64px font looks correct in a 300px-tall preview.
 */
import { useMemo } from 'react';
import { applyTextCase, cueAt, wrapText } from '@/lib/captions/build';
import { fontStack } from '@/lib/captions/presets';
import { ASPECT_DIMENSIONS, type AspectRatio, type CaptionCue, type CaptionStyleConfig } from '@/types';
import { cn } from '@/lib/utils';

export function CaptionOverlay({
  cues,
  style,
  aspectRatio,
  /** Current time in clip-relative seconds. */
  time,
  /** Rendered height of the preview box, in CSS pixels. */
  previewHeight,
  className,
}: {
  cues: CaptionCue[];
  style: CaptionStyleConfig;
  aspectRatio: AspectRatio;
  time: number;
  previewHeight: number;
  className?: string;
}) {
  const canvas = ASPECT_DIMENSIONS[aspectRatio] ?? ASPECT_DIMENSIONS['9:16'];
  // One scale factor converts every canvas-space measurement to preview space.
  const scale = previewHeight > 0 ? previewHeight / canvas.height : 0;

  const cue = useMemo(() => cueAt(cues, time), [cues, time]);

  if (!cue || scale <= 0) return null;

  const words = cue.words?.length ? cue.words.map((w) => w.w) : cue.text.split(/\s+/).filter(Boolean);
  const emphasis = new Set(cue.emphasis ?? []);

  // Wrap on the plain text, then map the breaks back onto the word list so the
  // per-word styling survives — exactly what the ASS compiler does.
  const lines = wrapText(
    words.map((w) => applyTextCase(w, style.textCase)).join(' '),
    style.maxCharsPerLine,
    style.maxLines,
  );

  const lineWords: Array<Array<{ text: string; index: number }>> = [];
  let cursor = 0;
  for (const line of lines) {
    const count = line.split(/\s+/).filter(Boolean).length;
    lineWords.push(
      words.slice(cursor, cursor + count).map((w, i) => ({
        text: applyTextCase(w, style.textCase),
        index: cursor + i,
      })),
    );
    cursor += count;
  }
  if (cursor < words.length && lineWords.length) {
    lineWords[lineWords.length - 1].push(
      ...words.slice(cursor).map((w, i) => ({ text: applyTextCase(w, style.textCase), index: cursor + i })),
    );
  }

  const fontSize = style.fontSize * scale;
  const strokeWidth = style.strokeWidth * scale;
  const marginPx = style.marginY * previewHeight;

  // A text stroke via four shadows: text-stroke is not reliable across engines.
  const strokeShadow =
    strokeWidth > 0
      ? [
          `${strokeWidth}px 0 0 ${style.strokeColor}`,
          `-${strokeWidth}px 0 0 ${style.strokeColor}`,
          `0 ${strokeWidth}px 0 ${style.strokeColor}`,
          `0 -${strokeWidth}px 0 ${style.strokeColor}`,
          `${strokeWidth * 0.7}px ${strokeWidth * 0.7}px 0 ${style.strokeColor}`,
          `-${strokeWidth * 0.7}px ${strokeWidth * 0.7}px 0 ${style.strokeColor}`,
          `${strokeWidth * 0.7}px -${strokeWidth * 0.7}px 0 ${style.strokeColor}`,
          `-${strokeWidth * 0.7}px -${strokeWidth * 0.7}px 0 ${style.strokeColor}`,
        ].join(', ')
      : '';

  const dropShadow =
    style.shadowBlur > 0
      ? `${style.shadowOffset * scale}px ${style.shadowOffset * scale}px ${style.shadowBlur * scale}px ${style.shadowColor}`
      : '';

  const textShadow = [strokeShadow, dropShadow].filter(Boolean).join(', ');

  const position =
    style.position === 'top'
      ? { top: marginPx }
      : style.position === 'center'
        ? { top: '50%', transform: 'translateY(-50%)' }
        : { bottom: marginPx };

  // Karaoke and word-by-word key off the word timings.
  const activeWordIndex =
    (style.animation === 'karaoke' || style.animation === 'word-by-word') && cue.words?.length
      ? cue.words.findIndex((w) => time >= w.s && time < w.e)
      : -1;

  return (
    <div
      className={cn('pointer-events-none absolute inset-x-0 flex justify-center px-[6%]', className)}
      style={position}
      aria-hidden
    >
      <div
        className="max-w-full text-center"
        style={{
          fontFamily: fontStack(style.fontFamily),
          fontSize,
          fontWeight: style.fontWeight,
          lineHeight: style.lineHeight,
          letterSpacing: style.letterSpacing * scale,
          color: style.color,
          textShadow: textShadow || undefined,
          backgroundColor:
            style.backgroundOpacity > 0
              ? hexToRgba(style.backgroundColor, style.backgroundOpacity)
              : undefined,
          borderRadius: style.backgroundOpacity > 0 ? style.backgroundRadius * scale : undefined,
          padding: style.backgroundOpacity > 0 ? `${fontSize * 0.22}px ${fontSize * 0.4}px` : undefined,
        }}
      >
        {lineWords.map((line, lineIndex) => (
          // Explicit breaks come from `wrapText`; allowing a further natural
          // wrap here is the safety net for a line that is still too wide,
          // matching libass rather than clipping the end of a word.
          <div key={lineIndex} className="text-balance break-words">
            {line.map(({ text, index }, i) => {
              const isEmphasised = emphasis.has(index) && style.highlightKeywords;
              const isActive =
                activeWordIndex >= 0 &&
                (style.animation === 'karaoke' ? index <= activeWordIndex : index === activeWordIndex);

              // word-by-word shows one word at a time, as ASS does.
              if (style.animation === 'word-by-word' && activeWordIndex >= 0 && index !== activeWordIndex) {
                return null;
              }

              return (
                <span
                  key={index}
                  style={{
                    color: isEmphasised || isActive ? style.highlightColor : undefined,
                    textTransform: isEmphasised && style.uppercaseKeywords ? 'uppercase' : undefined,
                    transition: 'color 90ms linear',
                  }}
                >
                  {text}
                  {i < line.length - 1 ? ' ' : ''}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function hexToRgba(hex: string, alpha: number): string {
  let clean = hex.replace('#', '');
  if (clean.length === 3) clean = clean.split('').map((c) => c + c).join('');
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
