'use client';

/**
 * Phone notifications (src/services/push.ts): the owner subscribes to a
 * topic in the ntfy app and pastes its address here. Posts, failures, goals
 * and a daily summary then reach the phone.
 */
import { useCallback, useEffect, useState } from 'react';
import { BellRing, Send, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';

interface PushData {
  url: string | null;
}

/** A topic name nobody will guess: anyone who knows a public ntfy topic can read it. */
function suggestTopic(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return `https://ntfy.sh/clipforge-${Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16)}`;
}

export function PushCard() {
  const [data, setData] = useState<PushData | null>(null);
  const [draft, setDraft] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await api.get<PushData>('/api/settings/push');
      setData(d);
      setDraft(d.url ?? '');
    } catch {
      setData(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useAsync((url: string | null) => api.put<PushData>('/api/settings/push', { url }), {
    successMessage: 'Saved. Send a test to check your phone.',
    onSuccess: (d) => {
      setData(d as PushData);
      setDraft((d as PushData).url ?? '');
    },
  });
  const test = useAsync(() => api.post('/api/settings/push', {}), { successMessage: 'Test sent.' });

  if (!data) return null;
  const changed = draft.trim() !== (data.url ?? '');

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2">
          <BellRing className="size-4" />
          Phone notifications
          {data.url && <Badge variant="secondary">On</Badge>}
        </CardTitle>
        <CardDescription>
          Get a notification when a clip is posted or a post fails, when a goal is reached (views, posts, days in a
          row) and a summary of the day at 21:30. Install the free ntfy app (Android or iPhone), tap +, subscribe to the
          topic below, then save it here. The topic name works like a password: anyone who knows it can read the
          messages, so keep the random one.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="https://ntfy.sh/your-topic"
            className="min-w-64 flex-1 font-mono text-xs"
            spellCheck={false}
          />
          {!draft && (
            <Button size="sm" variant="outline" onClick={() => setDraft(suggestTopic())}>
              Make a topic
            </Button>
          )}
          <Button size="sm" onClick={() => void save.run(draft.trim() || null)} disabled={!changed || save.pending}>
            Save
          </Button>
        </div>
        {data.url && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => void test.run()} disabled={test.pending || changed}>
              <Send className="size-4" />
              Send a test
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void save.run(null)} disabled={save.pending}>
              <Trash2 className="size-4" />
              Turn off
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
