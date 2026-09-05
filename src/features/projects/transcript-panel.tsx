'use client';

/**
 * The transcript browser.
 *
 * Paged rather than loaded whole: an hour of speech is thousands of segments,
 * and rendering them all would jank the page and blow up memory.
 */
import { useCallback, useEffect, useState } from 'react';
import { FileText, Loader2, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/common/empty-state';
import { InlineError } from '@/components/common/error-state';
import { api, describeError } from '@/lib/client/api';
import { formatTimecode } from '@/lib/utils';

interface SegmentRow {
  index: number;
  start: number;
  end: number;
  text: string;
  confidence: number;
  speaker: { key: string; label: string; color: string } | null;
  wordCount: number;
}

interface TranscriptResponse {
  transcript: {
    language: string;
    provider: string;
    model: string | null;
    confidence: number;
    speakers: Array<{ key: string; label: string; color: string; totalSpeakingSec: number }>;
  };
  segments: SegmentRow[];
  total: number;
  offset: number;
  limit: number;
}

const PAGE_SIZE = 200;

export function TranscriptPanel({
  projectId,
  transcript,
}: {
  projectId: string;
  transcript: { provider: string; language: string; confidence: number } | null;
}) {
  const [segments, setSegments] = useState<SegmentRow[]>([]);
  const [meta, setMeta] = useState<TranscriptResponse['transcript'] | null>(null);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(
    async (nextOffset: number, append: boolean) => {
      setLoading(true);
      try {
        setError(null);
        const params = new URLSearchParams({
          offset: String(nextOffset),
          limit: String(PAGE_SIZE),
          ...(debounced ? { q: debounced } : {}),
        });
        const data = await api.get<TranscriptResponse>(`/api/projects/${projectId}/transcript?${params}`);
        setMeta(data.transcript);
        setTotal(data.total);
        setSegments((prev) => (append ? [...prev, ...data.segments] : data.segments));
      } catch (err) {
        setError(describeError(err).message);
      } finally {
        setLoading(false);
      }
    },
    [projectId, debounced],
  );

  useEffect(() => {
    void load(0, false);
  }, [load]);

  if (!transcript) {
    return (
      <EmptyState
        icon={FileText}
        title="No transcript yet"
        description="The transcript appears once the analysis reaches the transcription step."
      />
    );
  }

  const hasMore = segments.length < total;

  return (
    <div className="space-y-4">
      {/* Header */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{meta?.language ?? transcript.language}</Badge>
            <Badge variant="muted">{meta?.provider ?? transcript.provider}</Badge>
            <span className="text-xs text-muted-foreground">
              {Math.round((meta?.confidence ?? transcript.confidence) * 100)}% confidence · {total} segments
            </span>
          </div>

          {meta && meta.speakers.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              {meta.speakers.map((s) => (
                <span key={s.key} className="inline-flex items-center gap-1.5 text-xs">
                  <span className="size-2 rounded-full" style={{ backgroundColor: s.color }} aria-hidden />
                  {s.label}
                  <span className="text-muted-foreground">{Math.round(s.totalSpeakingSec)}s</span>
                </span>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Search */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search the transcript"
          className="pl-9 pr-9"
          aria-label="Search transcript"
        />
        {search && (
          <button
            onClick={() => setSearch('')}
            className="absolute right-0 top-0 grid h-10 w-9 place-items-center text-muted-foreground hover:text-foreground"
            aria-label="Clear search"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      {error && <InlineError message={error} />}

      {segments.length === 0 && !loading ? (
        <EmptyState
          icon={Search}
          title="No matching segments"
          description="Try a different search term."
        />
      ) : (
        <Card>
          <CardContent className="divide-y divide-border p-0">
            {segments.map((segment) => (
              <div key={segment.index} className="flex gap-4 px-4 py-3 transition-colors hover:bg-accent/30">
                <span className="w-16 shrink-0 pt-0.5 font-mono text-xs tabular text-muted-foreground">
                  {formatTimecode(segment.start, 1)}
                </span>

                {segment.speaker && (
                  <span
                    className="mt-1.5 size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: segment.speaker.color }}
                    title={segment.speaker.label}
                    aria-label={segment.speaker.label}
                  />
                )}

                <p className="min-w-0 flex-1 text-sm leading-relaxed">{segment.text}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {hasMore && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            loading={loading}
            onClick={() => {
              const next = offset + PAGE_SIZE;
              setOffset(next);
              void load(next, true);
            }}
          >
            {loading ? <Loader2 className="size-4 animate-spin" /> : null}
            Load more ({total - segments.length} remaining)
          </Button>
        </div>
      )}
    </div>
  );
}
