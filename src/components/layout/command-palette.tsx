'use client';

/**
 * ⌘K: jump to any page or project, or run an action, from anywhere.
 *
 * Projects are fetched when the palette opens and searched on the server as
 * the query changes, so it works the same with five projects or five hundred.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FolderOpen, LogOut, Plus } from 'lucide-react';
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
import { api } from '@/lib/client/api';
import { NAV_ITEMS } from './navigation';
import { useRegisteredCommands } from './page-commands';

interface ProjectHit {
  id: string;
  name: string;
  status: string;
  clipCount: number;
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
      title="Buscar"
      description="Vá para uma página ou projeto, ou faça uma ação."
      // Escape closes it; an X would sit on top of the search field.
      showCloseButton={false}
    >
      {/* Projects are already filtered by the server; cmdk must not filter them again. */}
      <CommandInput
        placeholder="Buscar projeto, página ou ação…"
        value={query}
        onValueChange={setQuery}
        // The row is the field; the global focus ring would box the bare input inside it.
        className="focus-visible:ring-0 focus-visible:ring-offset-0"
      />
      <CommandList>
        <CommandEmpty>Nada com “{query}”.</CommandEmpty>

        {pageCommands.length > 0 && (
          <CommandGroup heading="Nesta página">
            {pageCommands.map((c) => {
              const Icon = c.icon;
              return (
                <CommandItem
                  key={c.id}
                  value={`nesta página ${c.label} ${c.id}`}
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
          <CommandGroup heading="Projetos">
            {projects.map((p) => (
              <CommandItem key={p.id} value={`projeto ${p.name} ${p.id}`} keywords={[query]} onSelect={() => go(`/projects/${p.id}`)}>
                <FolderOpen />
                <span className="truncate">{p.name}</span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {p.clipCount} {p.clipCount === 1 ? 'clipe' : 'clipes'}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        <CommandGroup heading="Ir para">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <CommandItem key={item.href} value={`página ${item.label}`} onSelect={() => go(item.href)}>
                <Icon />
                {item.label}
              </CommandItem>
            );
          })}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Ações">
          <CommandItem value="ação novo projeto enviar vídeo" onSelect={() => go('/projects/new')}>
            <Plus />
            Novo projeto
          </CommandItem>
          {onSignOut && (
            <CommandItem
              value="ação sair"
              onSelect={() => {
                onOpenChange(false);
                onSignOut();
              }}
            >
              <LogOut />
              Sair
            </CommandItem>
          )}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
