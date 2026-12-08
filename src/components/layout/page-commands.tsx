'use client';

/**
 * Commands a page offers to the ⌘K palette ("On this page").
 *
 * A page calls usePageCommands with what it can do right now (render this
 * clip, start the analysis…); the palette lists them above the global
 * navigation. They are dropped again when the page unmounts.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

export interface PageCommand {
  id: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  /** Shown on the right, e.g. "Ctrl+S". */
  shortcut?: string;
  /** Extra words the search should match. */
  keywords?: string[];
  disabled?: boolean;
  onSelect: () => void;
}

interface Registry {
  commands: PageCommand[];
  set: (owner: symbol, commands: PageCommand[] | null) => void;
}

const PageCommandsContext = createContext<Registry | null>(null);

export function PageCommandsProvider({ children }: { children: React.ReactNode }) {
  const [byOwner, setByOwner] = useState<Map<symbol, PageCommand[]>>(() => new Map());
  // Stable, so registering never re-triggers the effects that register.
  const set = useCallback<Registry['set']>(
    (owner, commands) =>
      setByOwner((prev) => {
        const next = new Map(prev);
        if (commands) next.set(owner, commands);
        else next.delete(owner);
        return next;
      }),
    [],
  );
  const value = useMemo<Registry>(() => ({ commands: [...byOwner.values()].flat(), set }), [byOwner, set]);
  return <PageCommandsContext.Provider value={value}>{children}</PageCommandsContext.Provider>;
}

/** What the palette shows under "On this page". */
export function useRegisteredCommands(): PageCommand[] {
  return useContext(PageCommandsContext)?.commands ?? [];
}

/**
 * Offer commands while this component is mounted. Pass a fresh array whenever
 * what they do or whether they are enabled changes; the handlers always run
 * the latest version, so stale closures are not a concern.
 */
export function usePageCommands(commands: PageCommand[]) {
  const registry = useContext(PageCommandsContext);
  const set = registry?.set;
  const owner = useRef(Symbol('page-commands')).current;

  // Only what the palette renders decides whether to re-register; handlers are
  // read through a ref so a new closure every render costs nothing.
  const latest = useRef(commands);
  latest.current = commands;
  const shape = commands.map((c) => `${c.id}:${c.label}:${c.disabled ? 1 : 0}:${c.shortcut ?? ''}`).join('|');

  useEffect(() => {
    if (!set) return;
    set(
      owner,
      latest.current.map((c) => ({
        ...c,
        onSelect: () => latest.current.find((l) => l.id === c.id)?.onSelect(),
      })),
    );
  }, [set, owner, shape]);

  useEffect(() => () => set?.(owner, null), [set, owner]);
}
