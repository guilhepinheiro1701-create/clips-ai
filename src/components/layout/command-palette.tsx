'use client';

/**
 * ⌘K: jump to any page or project, or run an action, from anywhere.
 *
 * Projects are fetched when the palette opens and searched on the server as
 * the query changes, so it works the same with five projects or five hundred.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FolderOpen, LogOut, Moon, Plus, Search, Sun } from 'lucide-react';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import { Kbd } from '@/components/ui/kbd';
import { useTheme } from '@/components/theme-provider';
import { api } from '@/lib/client/api';
import { NAV_ITEMS } from './sidebar-nav';
import { useRegisteredCommands } from './page-commands';

interface ProjectHit {
  id: string;
  name: string;
  status: string;
  clipCount: number;
}

export function CommandPaletteTrigger({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group hidden h-9 w-full max-w-sm items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:bg-muted/70 hover:text-foreground md:flex"
    >
      <Search className="size-4" />
      <span className="flex-1 text-left">Search or run a command…</span>
      <Kbd>⌘K</Kbd>
    </button>
  );
}

export function CommandPalette({
  open,
  onOpenChange,
  onSignOut,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Left out when there is no session to leave. */
  onSignOut?: () => void;
}) {
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const [query, setQuery] = useState('');
  const [projects, setProjects] = useState<ProjectHit[]>([]);
  const request = useRef(0);
  const pageCommands = useRegisteredCommands();

  // ⌘K / Ctrl+K toggles it from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

  // Server-side search, debounced; the latest request wins.
  useEffect(() => {
    if (!open) return;
    const id = ++request.current;
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ pageSize: '8' });
      if (query.trim()) params.set('q', query.trim());
      const data = await api
        .get<{ items: ProjectHit[] }>(`/api/projects?${params}`)
        .catch(() => ({ items: [] as ProjectHit[] }));
      if (id === request.current) setProjects(data.items);
    }, query ? 150 : 0);
    return () => clearTimeout(timer);
  }, [open, query]);

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const go = useCallback(
    (href: string) => {
      onOpenChange(false);
      router.push(href);
    },
    [onOpenChange, router],
  );

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search"
      description="Jump to a page or project, or run an action."
      // Escape closes it; an X would sit on top of the search field.
      showCloseButton={false}
    >
      {/* Projects are already filtered by the server; cmdk must not filter them again. */}
      <CommandInput
        placeholder="Search or run a command…"
        value={query}
        onValueChange={setQuery}
        // The row is the field; the global focus ring would box the bare input inside it.
        className="focus-visible:ring-0 focus-visible:ring-offset-0"
      />
      <CommandList>
        <CommandEmpty>Nothing matches “{query}”.</CommandEmpty>

        {pageCommands.length > 0 && (
          <CommandGroup heading="On this page">
            {pageCommands.map((c) => {
              const Icon = c.icon;
              return (
                <CommandItem
                  key={c.id}
                  value={`this page ${c.label} ${c.id}`}
                  keywords={c.keywords}
                  disabled={c.disabled}
                  onSelect={() => {
                    onOpenChange(false);
                    c.onSelect();
                  }}
                >
                  {Icon && <Icon />}
                  {c.label}
                  {c.shortcut && <CommandShortcut>{c.shortcut}</CommandShortcut>}
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}

        {projects.length > 0 && (
          <CommandGroup heading="Projects">
            {projects.map((p) => (
              <CommandItem key={p.id} value={`project ${p.name} ${p.id}`} keywords={[query]} onSelect={() => go(`/projects/${p.id}`)}>
                <FolderOpen />
                <span className="truncate">{p.name}</span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {p.clipCount} {p.clipCount === 1 ? 'clip' : 'clips'}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        <CommandGroup heading="Go to">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <CommandItem key={item.href} value={`page ${item.label}`} onSelect={() => go(item.href)}>
                <Icon />
                {item.label}
              </CommandItem>
            );
          })}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Actions">
          <CommandItem value="action new project upload" onSelect={() => go('/projects/new')}>
            <Plus />
            New project
          </CommandItem>
          <CommandItem
            value="action toggle theme dark light"
            onSelect={() => {
              setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
              onOpenChange(false);
            }}
          >
            {resolvedTheme === 'dark' ? <Sun /> : <Moon />}
            Switch to {resolvedTheme === 'dark' ? 'light' : 'dark'} theme
          </CommandItem>
          {onSignOut && (
            <CommandItem
              value="action sign out log out"
              onSelect={() => {
                onOpenChange(false);
                onSignOut();
              }}
            >
              <LogOut />
              Sign out
            </CommandItem>
          )}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
