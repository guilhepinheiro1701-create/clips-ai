'use client';

/**
 * Settings > MCP: let Claude (Desktop or Code, on a Pro or Max plan) or
 * another MCP client use ClipForge — import and process videos, read
 * transcripts, pick and render clips, teach the learning presets. The token is
 * shown once; ClipForge keeps only its hash.
 */
import { useCallback, useEffect, useState } from 'react';
import { Copy, Plug, RefreshCw, Power } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/client/api';
import { copyText } from '@/lib/client/clipboard';
import { useAsync } from '@/hooks/use-async';

interface McpData {
  available: boolean;
  enabled: boolean;
  tools: string[];
}

function Snippet({ label, text }: { label: string; text: string }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs font-medium">
        {label}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void copyText(text).then(() => toast.success('Copied'))}
        >
          <Copy className="size-3.5" />
          Copy
        </Button>
      </div>
      <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs">{text}</pre>
    </div>
  );
}

export function McpCard() {
  const [data, setData] = useState<McpData | null>(null);
  const [token, setToken] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.get<McpData>('/api/settings/mcp'));
    } catch {
      setData(null);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const enable = useAsync(() => api.post<{ token: string }>('/api/settings/mcp'), {
    onSuccess: (r) => {
      setToken((r as { token: string }).token);
      void load();
    },
  });
  const disable = useAsync(() => api.delete('/api/settings/mcp'), {
    successMessage: 'MCP turned off: the token no longer works.',
    onSuccess: () => {
      setToken(null);
      void load();
    },
  });

  if (!data?.available) return null;
  const url = typeof window === 'undefined' ? '' : `${window.location.origin}/api/mcp`;
  const shownToken = token ?? '<your token>';
  const desktop = JSON.stringify(
    {
      mcpServers: {
        clipforge: {
          command: 'npx',
          args: ['-y', 'mcp-remote', url, '--allow-http', '--header', 'Authorization:${CLIPFORGE_AUTH}'],
          env: { CLIPFORGE_AUTH: `Bearer ${shownToken}` },
        },
      },
    },
    null,
    2,
  );
  const code = `claude mcp add --transport http clipforge ${url} --header "Authorization: Bearer ${shownToken}"`;

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2">
          <Plug className="size-4" />
          MCP (Claude and other AI apps)
          {data.enabled && <Badge variant="secondary">On</Badge>}
        </CardTitle>
        <CardDescription>
          Let Claude use ClipForge with your Claude Pro or Max plan: it can import a link, read the transcript, choose and
          render its own clips, and teach your learning presets. It runs on your home network only. ChatGPT can only
          connect to an MCP server published on the internet with HTTPS, which ClipForge does not do.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void enable.run()} disabled={enable.pending}>
            {data.enabled ? <RefreshCw className="size-4" /> : <Power className="size-4" />}
            {data.enabled ? 'New token' : 'Turn on'}
          </Button>
          {data.enabled && (
            <Button size="sm" variant="ghost" onClick={() => void disable.run()} disabled={disable.pending}>
              Turn off
            </Button>
          )}
        </div>
        {token && (
          <p className="text-sm text-amber-600 dark:text-amber-400">
            Copy it now: the token is shown only once. A new token replaces it.
          </p>
        )}
        {(token || data.enabled) && (
          <>
            <Snippet label="Claude Desktop (Settings > Developer > Edit config)" text={desktop} />
            <Snippet label="Claude Code" text={code} />
            <p className="text-xs text-muted-foreground">
              Tools: {data.tools.join(', ')}. Then ask Claude, for example: “import this video and pick the 5 best clips
              yourself”. Claude Desktop needs Node.js on the computer for <code>npx</code>.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
