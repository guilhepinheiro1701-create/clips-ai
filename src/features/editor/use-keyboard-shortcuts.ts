'use client';

/**
 * Editor keyboard shortcuts.
 *
 * Every handler is skipped while focus is in a text field — otherwise typing
 * "s" in the title box would split the clip.
 */
import { useEffect, useRef } from 'react';

export interface ShortcutHandlers {
  onPlayPause?: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onSplit?: () => void;
  onDelete?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onSave?: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    // Radix menus and dialogs handle their own keys.
    Boolean(target.closest('[role="dialog"],[role="menu"],[role="listbox"]'))
  );
}

export function useKeyboardShortcuts(handlers: ShortcutHandlers, enabled = true) {
  // Keep handlers in a ref so the listener is attached exactly once.
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;

      const mod = event.metaKey || event.ctrlKey;
      const h = ref.current;

      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) h.onRedo?.();
        else h.onUndo?.();
        return;
      }

      if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        h.onRedo?.();
        return;
      }

      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        h.onSave?.();
        return;
      }

      if (mod) return; // leave every other modifier combo to the browser

      switch (event.key) {
        case ' ':
        case 'Spacebar':
          event.preventDefault();
          h.onPlayPause?.();
          break;
        case 'ArrowLeft':
          event.preventDefault();
          h.onPrevious?.();
          break;
        case 'ArrowRight':
          event.preventDefault();
          h.onNext?.();
          break;
        case 's':
        case 'S':
          event.preventDefault();
          h.onSplit?.();
          break;
        case 'Delete':
        case 'Backspace':
          event.preventDefault();
          h.onDelete?.();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}

export const SHORTCUTS = [
  { keys: ['Espaço'], label: 'Tocar ou pausar' },
  { keys: ['←'], label: 'Fala anterior' },
  { keys: ['→'], label: 'Próxima fala' },
  { keys: ['S'], label: 'Dividir a fala aqui' },
  { keys: ['Delete'], label: 'Apagar a fala escolhida' },
  { keys: ['Ctrl', 'Z'], label: 'Desfazer' },
  { keys: ['Ctrl', 'Shift', 'Z'], label: 'Refazer' },
  { keys: ['Ctrl', 'S'], label: 'Salvar' },
] as const;
