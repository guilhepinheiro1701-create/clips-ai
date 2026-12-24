'use client';

import { useEffect, useRef, useState } from 'react';

/** How far into the text to stop: after the word at `from`, so a word never shows by halves. */
function wordEnd(text: string, from: number): number {
  const m = /\s+/g;
  m.lastIndex = from;
  const hit = m.exec(text);
  return hit ? hit.index + hit[0].length : text.length;
}

/**
 * An answer arrives in bursts; this writes it at an even pace, faster the more is waiting.
 * What was already there when the page opened is shown at once.
 */
export function useReveal(text: string, running: boolean): { shown: number; writing: boolean } {
  const [shown, setShown] = useState(text.length);
  const now = useRef({ text, running, at: text.length });
  now.current.text = text;
  now.current.running = running;
  const behind = shown < text.length;
  useEffect(() => {
    if (!behind) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { now.current.at = text.length; setShown(text.length); return; }
    let frame = 0;
    let last = performance.now();
    const step = (t: number) => {
      const n = now.current;
      // A hidden tab gets no frames; on return it does not replay what it missed.
      const passed = (t - last) / 1000;
      last = t;
      const left = n.text.length - n.at;
      n.at = passed > 1 ? n.text.length : Math.min(n.text.length, n.at + Math.max(n.running ? 45 : 130, left * (n.running ? 1.6 : 3)) * passed);
      const stop = n.at >= n.text.length ? n.text.length : wordEnd(n.text, Math.floor(n.at));
      setShown(stop);
      if (n.at < n.text.length) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [behind]); // eslint-disable-line react-hooks/exhaustive-deps -- the loop reads the newest text from the ref
  return { shown: Math.min(shown, text.length), writing: behind };
}
