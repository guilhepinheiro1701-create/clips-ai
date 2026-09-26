'use client';

/**
 * Caption preset gallery.
 *
 * Each card renders a live sample using the same overlay component the editor
 * and the renderer use, so the preview is genuinely what the preset produces —
 * not a static screenshot that drifts out of date.
 */
import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Play, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/common/page-header';
import { ErrorState } from '@/components/common/error-state';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CaptionOverlay } from '@/features/editor/caption-overlay';
import { CaptionStylePanel } from '@/features/editor/caption-style-panel';
import { api, describeError } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';
import { mergeCaptionStyle } from '@/lib/captions/presets';
import { applyKeywordEmphasis } from '@/lib/captions/build';
import { cn } from '@/lib/utils';
import type { CaptionCue, CaptionPreset, CaptionStyleConfig } from '@/types';

interface StyleRow {
  id: string;
  name: string;
  presetKey: string | null;
  isSystem: boolean;
  config: CaptionStyleConfig;
}

/** The sample line every preview animates. */
const SAMPLE_TEXT = 'This one change doubled our retention';

function sampleCues(): CaptionCue[] {
  const words = SAMPLE_TEXT.split(' ');
  const per = 0.42;
  const cues: CaptionCue[] = [
    {
      start: 0,
      end: words.length * per,
      text: SAMPLE_TEXT,
      words: words.map((w, i) => ({ w, s: i * per, e: (i + 1) * per })),
    },
  ];
  applyKeywordEmphasis(cues, ['doubled', 'retention']);
  return cues;
}

export function TemplatesView() {
  const [styles, setStyles] = useState<StyleRow[]>([]);
  const [presets, setPresets] = useState<CaptionPreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [selected, setSelected] = useState<StyleRow | null>(null);
  const [draft, setDraft] = useState<CaptionStyleConfig | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<StyleRow | null>(null);
  const [time, setTime] = useState(0);

  const cues = sampleCues();
  const loopDuration = cues[0].end + 0.6;

  // One shared clock drives every preview, so the karaoke previews stay in sync.
  useEffect(() => {
    let raf = 0;
    const started = performance.now();
    const tick = () => {
      setTime(((performance.now() - started) / 1000) % loopDuration);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loopDuration]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError(null);
      const data = await api.get<{ styles: StyleRow[]; presets: CaptionPreset[] }>('/api/caption-styles');
      setStyles(data.styles);
      setPresets(data.presets);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveCopy = useAsync(
    async () => {
      if (!selected || !draft) return null;
      if (selected.isSystem) {
        return api.post<{ style: StyleRow }>('/api/caption-styles', {
          name: `${selected.name} (custom)`,
          presetKey: selected.presetKey ?? undefined,
          config: draft,
        });
      }
      return api.patch<{ style: StyleRow }>(`/api/caption-styles/${selected.id}`, { config: draft });
    },
    {
      onSuccess: (result) => {
        const row = (result as { style: StyleRow } | null)?.style;
        toast.success(selected?.isSystem ? 'Saved as a new style' : 'Style updated');
        if (row) setSelected(row);
        void load();
      },
    },
  );

  const remove = useAsync(
    async () => {
      if (!confirmDelete) return;
      await api.delete(`/api/caption-styles/${confirmDelete.id}`);
    },
    {
      successMessage: 'Style deleted.',
      onSuccess: () => {
        if (selected?.id === confirmDelete?.id) {
          setSelected(null);
          setDraft(null);
        }
        setConfirmDelete(null);
        void load();
      },
    },
  );

  if (error) {
    return (
      <div className="mx-auto max-w-7xl">
        <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />
      </div>
    );
  }

  const systemStyles = styles.filter((s) => s.isSystem);
  const customStyles = styles.filter((s) => !s.isSystem);

  return (
    <div className="mx-auto max-w-7xl space-y-8">
      <PageHeader
        title="Caption templates"
        description="Every preset below is what actually gets burned into your exports. Customise one and it becomes your own style."
      />

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 7 }, (_, i) => (
            <Skeleton key={i} className="aspect-[9/16] rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="space-y-8">
            <section className="space-y-3">
              <h2 className="text-sm font-semibold">Built-in presets</h2>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {systemStyles.map((style, i) => (
                  <PresetCard
                    key={style.id}
                    index={i}
                    style={style}
                    cues={cues}
                    time={time}
                    selected={selected?.id === style.id}
                    description={presets.find((p) => p.key === style.presetKey)?.description}
                    onSelect={() => {
                      setSelected(style);
                      setDraft(style.config);
                    }}
                  />
                ))}
              </div>
            </section>

            {customStyles.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-sm font-semibold">Your styles</h2>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {customStyles.map((style, i) => (
                    <PresetCard
                      key={style.id}
                      index={i}
                      style={style}
                      cues={cues}
                      time={time}
                      selected={selected?.id === style.id}
                      onSelect={() => {
                        setSelected(style);
                        setDraft(style.config);
                      }}
                      onDelete={() => setConfirmDelete(style)}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Editor */}
          <aside className="lg:sticky lg:top-20 lg:self-start">
            <Card>
              <CardContent className="p-4">
                {selected && draft ? (
                  <>
                    <div className="mb-4 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{selected.name}</p>
                        {selected.isSystem && (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            Built-in — saving creates your own copy.
                          </p>
                        )}
                      </div>
                      <Button
                        size="sm"
                        loading={saveCopy.pending}
                        onClick={() => void saveCopy.run()}
                      >
                        {selected.isSystem ? <Copy className="size-3.5" /> : <Check className="size-3.5" />}
                        {selected.isSystem ? 'Save copy' : 'Save'}
                      </Button>
                    </div>

                    <div className="max-h-[60vh] overflow-y-auto pr-1">
                      <CaptionStylePanel
                        style={draft}
                        activePreset={selected.presetKey ?? undefined}
                        onChange={(patch) => setDraft((prev) => (prev ? mergeCaptionStyle(prev, patch) : prev))}
                        onPreset={(key) => {
                          const preset = presets.find((p) => p.key === key);
                          if (preset) setDraft(preset.config);
                        }}
                      />
                    </div>
                  </>
                ) : (
                  <div className="py-12 text-center">
                    <Play className="mx-auto size-7 text-muted-foreground/40" />
                    <p className="mt-3 text-sm font-medium">Pick a preset</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      Select any card to preview it larger and adjust every property.
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          </aside>
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => !open && setConfirmDelete(null)}
        title={`Delete "${confirmDelete?.name}"?`}
        description="Clips already using this style keep their current look; only the saved template is removed."
        confirmLabel="Delete style"
        destructive
        loading={remove.pending}
        onConfirm={() => void remove.run()}
      />
    </div>
  );
}

function PresetCard({
  index = 0,
  style,
  cues,
  time,
  selected,
  description,
  onSelect,
  onDelete,
}: {
  index?: number;
  style: StyleRow;
  cues: CaptionCue[];
  time: number;
  selected: boolean;
  description?: string;
  onSelect: () => void;
  onDelete?: () => void;
}) {
  const [height, setHeight] = useState(0);

  return (
    <div
      style={{ animationDelay: `${Math.min(index, 12) * 50}ms` }}
      className={cn(
        'group relative animate-fade-in overflow-hidden rounded-xl border transition-all [animation-fill-mode:backwards] hover:-translate-y-0.5',
        selected ? 'border-primary ring-1 ring-primary/30' : 'border-border hover:border-primary/40',
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-pressed={selected}
      >
        <div
          ref={(node) => setHeight(node?.clientHeight ?? 0)}
          className="relative aspect-[9/16] overflow-hidden bg-gradient-to-br from-slate-800 via-slate-900 to-black"
        >
          <div className="absolute inset-0 bg-grid opacity-[0.07]" aria-hidden />
          {height > 0 && (
            <CaptionOverlay
              cues={cues}
              style={style.config}
              aspectRatio="9:16"
              time={time}
              previewHeight={height}
            />
          )}
        </div>

        <div className="space-y-1 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-sm font-medium">{style.name}</span>
            {style.isSystem ? (
              <Badge variant="muted">Built-in</Badge>
            ) : (
              <Badge variant="default">Custom</Badge>
            )}
          </div>
          {description && (
            <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{description}</p>
          )}
        </div>
      </button>

      {onDelete && (
        <Button
          variant="secondary"
          size="icon-sm"
          onClick={onDelete}
          className="absolute right-2 top-2 bg-black/60 text-white opacity-0 backdrop-blur-sm transition-opacity hover:bg-black/80 focus-visible:opacity-100 group-hover:opacity-100"
          aria-label={`Delete ${style.name}`}
        >
          <Trash2 className="size-3.5" />
        </Button>
      )}
    </div>
  );
}
