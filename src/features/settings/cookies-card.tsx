'use client';

/**
 * YouTube cookies for link imports (src/video/cookies.ts). YouTube asks some
 * home connections to prove they are not a bot; a signed-in browser's
 * cookies.txt gets past that. Hidden when the server has no place for one.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Cookie, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';

interface CookiesData {
  enabled: boolean;
  present: boolean;
  updatedAt: string | null;
  domains: string[];
}

export function CookiesCard() {
  const [data, setData] = useState<CookiesData | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.get<CookiesData>('/api/settings/cookies'));
    } catch {
      setData(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useAsync(async (file: File) => api.put<CookiesData>('/api/settings/cookies', { text: await file.text() }), {
    successMessage: 'Cookies saved. Paste the YouTube link again.',
    onSuccess: (result) => setData(result as CookiesData),
  });
  const remove = useAsync(() => api.delete<CookiesData>('/api/settings/cookies'), {
    successMessage: 'Cookies removed.',
    onSuccess: (result) => setData(result as CookiesData),
  });

  if (!data?.enabled) return null;
  const youtube = data.domains.includes('youtube.com');

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2">
          <Cookie className="size-4" />
          YouTube cookies
        </CardTitle>
        <CardDescription>
          YouTube sometimes refuses this server with &ldquo;confirm you&rsquo;re not a bot&rdquo;, even for public
          videos. Sign in to YouTube in a browser, export its cookies as a cookies.txt (for example with the &ldquo;Get
          cookies.txt LOCALLY&rdquo; extension) and add the file here. It stays on this server and is only sent to the
          sites it belongs to. A second, throwaway Google account is safer than your main one.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3">
        {data.present ? (
          <>
            <Badge variant={youtube ? 'secondary' : 'destructive'}>
              {youtube ? 'YouTube cookies added' : 'No YouTube cookies in this file'}
            </Badge>
            {data.updatedAt && (
              <span className="text-muted-foreground text-xs">Updated {new Date(data.updatedAt).toLocaleString()}</span>
            )}
          </>
        ) : (
          <span className="text-muted-foreground text-sm">No cookies added.</span>
        )}
        <div className="ml-auto flex gap-2">
          <input
            ref={input}
            type="file"
            accept=".txt,text/plain"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void save.run(file);
            }}
          />
          <Button size="sm" variant="outline" onClick={() => input.current?.click()} disabled={save.pending}>
            <Upload className="size-4" />
            {data.present ? 'Replace' : 'Add cookies.txt'}
          </Button>
          {data.present && (
            <Button size="sm" variant="ghost" onClick={() => void remove.run()} disabled={remove.pending}>
              <Trash2 className="size-4" />
              Remove
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
