'use client';

/**
 * Editor state with undo/redo.
 *
 * A single reducer owns everything the user can change, and every change goes
 * through `commit`, which pushes the previous state onto an undo stack. That is
 * what makes Ctrl+Z work without reloading anything.
 *
 * Rapid changes of the same kind (dragging a slider) are coalesced: without
 * that, one drag would fill the undo stack with a hundred entries.
 */
import type { AudioSettings } from '@/lib/audio-settings';
import type { Design } from '@/lib/design/schema';
import type { ClipLayout } from '@/lib/layout';
import type { PauseSettings } from '@/lib/pauses';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { AspectRatio, CaptionCue, CaptionStyleConfig, ReframePlan, TextOverlay } from '@/types';

export interface EditorState {
  start: number;
  end: number;
  title: string;
  description: string;
  hook: string;
  hashtags: string[];
  aspectRatio: AspectRatio;
  zoom: number;
  captions: CaptionCue[];
  captionStyle: CaptionStyleConfig;
  reframe: ReframePlan | null;
  overlays: TextOverlay[];
  thumbnailTime: number;
  audio: AudioSettings;
  layout: ClipLayout;
  /** Layers, footage, effects, sounds (src/lib/design), in seconds from `designOrigin`. */
  design: Design;
  /** The source second the design's times count from: a trim moves the clip's start, not this. */
  designOrigin: number;
  pauses: PauseSettings;
  /** Captions on this clip (its own switch, or the project's default). */
  captionsOn: boolean;
  /** The pipeline's auto zoom on this clip; the plan itself is read-only here. */
  autoZoomOn: boolean;
  /** Whoosh on each punch, pop on highlighted words (src/lib/sfx.ts). */
  sfxOn: boolean;
  autoZoom: { keyframes: Array<{ t: number; z: number }> } | null;
}

const MAX_HISTORY = 60;
/** Changes tagged the same and made within this window collapse into one. */
const COALESCE_MS = 600;

export interface UseEditorStateResult {
  state: EditorState;
  /** Apply a change and push history. `tag` enables coalescing. */
  commit: (updater: (prev: EditorState) => EditorState, tag?: string) => void;
  /** Apply a change without touching history (e.g. syncing from the server). */
  reset: (next: EditorState) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
  markSaved: (savedState?: EditorState) => void;
}

export function useEditorState(initial: EditorState): UseEditorStateResult {
  const [state, setState] = useState<EditorState>(initial);
  const [past, setPast] = useState<EditorState[]>([]);
  const [future, setFuture] = useState<EditorState[]>([]);

  // The last state written to the server, used to compute `dirty`.
  const savedRef = useRef<string>(JSON.stringify(initial));
  const lastTagRef = useRef<{ tag: string; at: number } | null>(null);
  const [savedSignature, setSavedSignature] = useState(savedRef.current);

  const commit = useCallback((updater: (prev: EditorState) => EditorState, tag?: string) => {
    setState((prev) => {
      const next = updater(prev);
      if (next === prev) return prev;

      const now = Date.now();
      const last = lastTagRef.current;
      const coalesce = Boolean(tag) && last !== null && last.tag === tag && now - last.at < COALESCE_MS;
      lastTagRef.current = tag ? { tag, at: now } : null;

      if (!coalesce) {
        setPast((stack) => {
          const appended = [...stack, prev];
          return appended.length > MAX_HISTORY ? appended.slice(appended.length - MAX_HISTORY) : appended;
        });
      }
      // Any new edit invalidates the redo branch.
      setFuture([]);
      return next;
    });
  }, []);

  const reset = useCallback((next: EditorState) => {
    setState(next);
    setPast([]);
    setFuture([]);
    lastTagRef.current = null;
    const signature = JSON.stringify(next);
    savedRef.current = signature;
    setSavedSignature(signature);
  }, []);

  const undo = useCallback(() => {
    setPast((stack) => {
      if (!stack.length) return stack;
      const previous = stack[stack.length - 1];
      setState((current) => {
        setFuture((f) => [current, ...f].slice(0, MAX_HISTORY));
        return previous;
      });
      lastTagRef.current = null;
      return stack.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((stack) => {
      if (!stack.length) return stack;
      const next = stack[0];
      setState((current) => {
        setPast((p) => [...p, current].slice(-MAX_HISTORY));
        return next;
      });
      lastTagRef.current = null;
      return stack.slice(1);
    });
  }, []);

  const markSaved = useCallback((savedState?: EditorState) => {
    const signature = JSON.stringify(savedState ?? state);
    savedRef.current = signature;
    setSavedSignature(signature);
  }, [state]);

  const dirty = useMemo(() => JSON.stringify(state) !== savedSignature, [state, savedSignature]);

  return {
    state,
    commit,
    reset,
    undo,
    redo,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    dirty,
    markSaved,
  };
}
