'use client';

/**
 * The transcript browser.
 *
 * Paged rather than loaded whole: an hour of speech is thousands of segments,
 * and rendering them all would jank the page and blow up memory.
 */
import { useCallback, useEffect, useState } from 'react';
import { FileText, Search } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { InlineError } from '@/components/common/error-state';
import { SearchField } from '@/components/common/search-field';
import { Button } from '@/components/ui/button';
import { api, describeError } from '@/lib/client/api';
import { formatTimecode } from '@/lib/utils';
import { languageWord, whole } from '@/lib/words';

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

  if (!transcript) return <EmptyState icon={FileText} title="Sem transcrição ainda" description="Ela aparece quando a análise passar dessa etapa." />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="px-2 text-[13px] text-muted-foreground">
          {languageWord(meta?.language ?? transcript.language)} · {meta?.provider ?? transcript.provider} · {Math.round((meta?.confidence ?? transcript.confidence) * 100)}% de certeza · {whole(total)} trechos
        </p>
        <SearchField value={search} onChange={setSearch} placeholder="Buscar na transcrição" className="w-full sm:w-72" />
      </div>
      {meta && meta.speakers.length > 1 && (
        <div className="flex flex-wrap gap-x-5 gap-y-1.5 px-2">
          {meta.speakers.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-2 text-[13px]">
              <span className="size-2 rounded-full" style={{ backgroundColor: s.color }} aria-hidden /> {s.label} <span className="tabular-nums text-foreground/50">{Math.round(s.totalSpeakingSec)} s</span>
            </span>
          ))}
        </div>
      )}
      {error && <InlineError message={error} />}
      {segments.length === 0 && !loading ? (
        <EmptyState icon={Search} title="Nenhum trecho assim" description="Tente outra palavra." />
      ) : (
        <div className="glass max-h-[70vh] overflow-y-auto p-2.5">
          {segments.map((segment) => (
            <div key={segment.index} className="flex gap-4 rounded-lg px-3 py-2 hover:bg-foreground/[0.05]">
              <span className="w-14 shrink-0 pt-px text-[13px] leading-[22px] tabular-nums text-foreground/50">{formatTimecode(segment.start, 0)}</span>
              {segment.speaker && <span className="mt-2 size-2 shrink-0 rounded-full" style={{ backgroundColor: segment.speaker.color }} title={segment.speaker.label} aria-label={segment.speaker.label} />}
              <p className="min-w-0 flex-1 text-[15px] leading-[22px]">{segment.text}</p>
            </div>
          ))}
        </div>
      )}
      {segments.length < total && (
        <div className="flex justify-center">
          <Button variant="outline" loading={loading} onClick={() => { const next = offset + PAGE_SIZE; setOffset(next); void load(next, true); }}>Carregar mais, faltam {whole(total - segments.length)}</Button>
        </div>
      )}
    </div>
  );
}
