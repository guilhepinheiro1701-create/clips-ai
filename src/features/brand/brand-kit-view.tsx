'use client';

/**
 * Brand kit management.
 *
 * Colours, fonts, a caption style and a watermark, applied automatically to
 * every clip when the project has "apply brand kit" on. The watermark preview
 * shows exactly where the logo lands in the rendered frame.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ImagePlus, Palette, Plus, Star, Trash2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PageHeader } from '@/components/common/page-header';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { api, ApiError, describeError } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';
import { localFileUrl } from '@/lib/client/media';
import { CAPTION_FONTS } from '@/lib/captions/presets';
import { cn } from '@/lib/utils';

interface BrandKit {
  id: string;
  name: string;
  isDefault: boolean;
  primaryColor: string;
  secondaryColor: string;
  textColor: string;
  fontFamily: string;
  logoKey: string | null;
  watermarkEnabled: boolean;
  watermarkPosition: string;
  watermarkOpacity: number;
  watermarkScale: number;
  captionStyleId: string | null;
  captionStyle: { id: string; name: string; presetKey: string | null } | null;
}

interface StyleOption {
  id: string;
  name: string;
  isSystem: boolean;
}

const POSITIONS = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-right', label: 'Bottom right' },
  { value: 'center', label: 'Centre' },
];

export function BrandKitView() {
  const [kits, setKits] = useState<BrandKit[]>([]);
  const [styles, setStyles] = useState<StyleOption[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<BrandKit | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    async (keepId?: string) => {
      setLoading(true);
      try {
        setError(null);
        const [kitData, styleData] = await Promise.all([
          api.get<{ brandKits: BrandKit[] }>('/api/brand-kits'),
          api.get<{ styles: StyleOption[] }>('/api/caption-styles'),
        ]);
        setKits(kitData.brandKits);
        setStyles(styleData.styles);

        const next =
          kitData.brandKits.find((k) => k.id === keepId) ??
          kitData.brandKits.find((k) => k.isDefault) ??
          kitData.brandKits[0] ??
          null;
        setActiveId(next?.id ?? null);
        setDraft(next ? { ...next } : null);
      } catch (err) {
        setError(describeError(err));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const save = useAsync(
    async () => {
      if (!draft) return;
      await api.patch(`/api/brand-kits/${draft.id}`, {
        name: draft.name,
        isDefault: draft.isDefault,
        primaryColor: draft.primaryColor,
        secondaryColor: draft.secondaryColor,
        textColor: draft.textColor,
        fontFamily: draft.fontFamily,
        watermarkEnabled: draft.watermarkEnabled,
        watermarkPosition: draft.watermarkPosition,
        watermarkOpacity: draft.watermarkOpacity,
        watermarkScale: draft.watermarkScale,
        captionStyleId: draft.captionStyleId,
      });
    },
    { successMessage: 'Brand kit saved.', onSuccess: () => void load(activeId ?? undefined) },
  );

  const create = useAsync(
    async () =>
      api.post<{ brandKit: BrandKit }>('/api/brand-kits', {
        name: `Brand kit ${kits.length + 1}`,
        primaryColor: '#7c5cff',
        secondaryColor: '#22d3ee',
        textColor: '#ffffff',
        fontFamily: 'Inter',
        watermarkEnabled: false,
        watermarkPosition: 'bottom-right',
        watermarkOpacity: 0.8,
        watermarkScale: 0.12,
      }),
    {
      successMessage: 'Brand kit created.',
      onSuccess: (result) => void load((result as { brandKit: BrandKit }).brandKit.id),
    },
  );

  const remove = useAsync(async () => api.delete(`/api/brand-kits/${activeId}`), {
    successMessage: 'Brand kit deleted.',
    onSuccess: () => {
      setConfirmDelete(false);
      void load();
    },
  });

  const uploadLogo = useAsync(
    async (file: File) => {
      const res = await fetch(`/api/brand-kits/${activeId}/logo`, {
        method: 'POST',
        headers: { 'content-type': file.type },
        body: file,
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        const err = (payload as { error?: { message?: string; code?: string } })?.error;
        throw new ApiError(err?.message ?? 'Logo upload failed.', err?.code ?? 'upload_failed', res.status);
      }
      return res.json();
    },
    { successMessage: 'Logo uploaded.', onSuccess: () => void load(activeId ?? undefined) },
  );

  const removeLogo = useAsync(async () => api.delete(`/api/brand-kits/${activeId}/logo`), {
    successMessage: 'Logo removed.',
    onSuccess: () => void load(activeId ?? undefined),
  });

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-96 rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-5xl">
        <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Brand Kit"
        description="Colours, fonts and a watermark applied automatically to every clip you generate."
        actions={
          <Button variant="outline" loading={create.pending} onClick={() => void create.run()}>
            <Plus className="size-4" />
            New kit
          </Button>
        }
      />

      {kits.length === 0 || !draft ? (
        <EmptyState
          icon={Palette}
          title="No brand kits"
          description="Create one to apply consistent colours and a watermark across every clip."
          action={
            <Button variant="gradient" loading={create.pending} onClick={() => void create.run()}>
              <Plus className="size-4" />
              Create brand kit
            </Button>
          }
        />
      ) : (
        <>
          {/* Kit selector */}
          {kits.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {kits.map((kit) => (
                <button
                  key={kit.id}
                  onClick={() => {
                    setActiveId(kit.id);
                    setDraft({ ...kit });
                  }}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-all',
                    kit.id === activeId
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/25'
                      : 'border-border hover:border-primary/40 hover:bg-accent/40',
                  )}
                >
                  <span className="size-3 rounded-full" style={{ backgroundColor: kit.primaryColor }} aria-hidden />
                  {kit.name}
                  {kit.isDefault && <Star className="size-3 fill-warning text-warning" />}
                </button>
              ))}
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="space-y-6">
              <Card>
                <CardHeader className="pb-4">
                  <CardTitle>Identity</CardTitle>
                  <CardDescription>Used for caption highlights and on-screen accents.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="kit-name">Name</Label>
                    <Input
                      id="kit-name"
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      maxLength={80}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <ColorInput
                      label="Primary"
                      value={draft.primaryColor}
                      onChange={(v) => setDraft({ ...draft, primaryColor: v })}
                    />
                    <ColorInput
                      label="Secondary"
                      value={draft.secondaryColor}
                      onChange={(v) => setDraft({ ...draft, secondaryColor: v })}
                    />
                    <ColorInput
                      label="Text"
                      value={draft.textColor}
                      onChange={(v) => setDraft({ ...draft, textColor: v })}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="kit-font">Caption font</Label>
                      <Select
                        value={draft.fontFamily}
                        onValueChange={(v) => setDraft({ ...draft, fontFamily: v })}
                      >
                        <SelectTrigger id="kit-font">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {CAPTION_FONTS.map((f) => (
                            <SelectItem key={f.value} value={f.value}>
                              <span style={{ fontFamily: f.stack }}>{f.label}</span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="kit-style">Caption style</Label>
                      <Select
                        value={draft.captionStyleId ?? 'none'}
                        onValueChange={(v) => setDraft({ ...draft, captionStyleId: v === 'none' ? null : v })}
                      >
                        <SelectTrigger id="kit-style">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Use the project&apos;s preset</SelectItem>
                          {styles.map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              {s.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-lg border border-border p-3">
                    <div>
                      <Label htmlFor="kit-default" className="cursor-pointer">
                        Default brand kit
                      </Label>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Pre-selected on every new project.
                      </p>
                    </div>
                    <Switch
                      id="kit-default"
                      checked={draft.isDefault}
                      onCheckedChange={(v) => setDraft({ ...draft, isDefault: v })}
                    />
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-4">
                  <CardTitle>Watermark</CardTitle>
                  <CardDescription>Composited into every rendered clip.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {draft.logoKey ? (
                    <div className="flex items-center gap-4 rounded-lg border border-border p-3">
                      <img
                        src={localFileUrl(draft.logoKey)}
                        alt="Brand logo"
                        className="size-14 rounded object-contain"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">Logo uploaded</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">PNG, JPEG or WebP, up to 5 MB.</p>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        loading={removeLogo.pending}
                        onClick={() => void removeLogo.run()}
                        aria-label="Remove logo"
                      >
                        <X className="size-4" />
                      </Button>
                    </div>
                  ) : (
                    <button
                      onClick={() => fileRef.current?.click()}
                      className="flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed border-border p-6 transition-colors hover:border-primary/50 hover:bg-accent/30"
                    >
                      {uploadLogo.pending ? (
                        <Upload className="size-5 animate-pulse text-muted-foreground" />
                      ) : (
                        <ImagePlus className="size-5 text-muted-foreground" />
                      )}
                      <span className="text-sm font-medium">Upload a logo</span>
                      <span className="text-xs text-muted-foreground">PNG, JPEG or WebP · max 5 MB</span>
                    </button>
                  )}

                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void uploadLogo.run(file);
                    }}
                  />

                  <div className="flex items-center justify-between rounded-lg border border-border p-3">
                    <div>
                      <Label htmlFor="kit-watermark" className="cursor-pointer">
                        Show the watermark
                      </Label>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {draft.logoKey ? 'Burned into every render.' : 'Upload a logo first.'}
                      </p>
                    </div>
                    <Switch
                      id="kit-watermark"
                      checked={draft.watermarkEnabled}
                      disabled={!draft.logoKey}
                      onCheckedChange={(v) => setDraft({ ...draft, watermarkEnabled: v })}
                    />
                  </div>

                  {draft.watermarkEnabled && draft.logoKey && (
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <Label htmlFor="kit-position">Position</Label>
                        <Select
                          value={draft.watermarkPosition}
                          onValueChange={(v) => setDraft({ ...draft, watermarkPosition: v })}
                        >
                          <SelectTrigger id="kit-position">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {POSITIONS.map((p) => (
                              <SelectItem key={p.value} value={p.value}>
                                {p.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <SliderRow
                        label="Opacity"
                        value={draft.watermarkOpacity}
                        min={0.1}
                        max={1}
                        step={0.05}
                        format={(v) => `${Math.round(v * 100)}%`}
                        onChange={(v) => setDraft({ ...draft, watermarkOpacity: v })}
                      />
                      <SliderRow
                        label="Size"
                        value={draft.watermarkScale}
                        min={0.04}
                        max={0.4}
                        step={0.01}
                        format={(v) => `${Math.round(v * 100)}% of width`}
                        onChange={(v) => setDraft({ ...draft, watermarkScale: v })}
                      />
                    </div>
                  )}
                </CardContent>
              </Card>

              <div className="flex items-center justify-between">
                <Button
                  variant="ghost"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={kits.length <= 1}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 className="size-4" />
                  Delete kit
                </Button>
                <Button variant="gradient" loading={save.pending} onClick={() => void save.run()}>
                  <Check className="size-4" />
                  Save changes
                </Button>
              </div>
            </div>

            {/* Live preview */}
            <aside className="lg:sticky lg:top-20 lg:self-start">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm">Preview</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="relative aspect-[9/16] overflow-hidden rounded-lg bg-gradient-to-br from-slate-800 to-black">
                    <div className="absolute inset-0 bg-grid opacity-[0.07]" aria-hidden />

                    <div className="absolute inset-x-4 bottom-[22%] text-center">
                      <p
                        className="text-lg font-black leading-tight"
                        style={{ color: draft.textColor, fontFamily: draft.fontFamily, textShadow: '0 2px 8px rgba(0,0,0,0.9)' }}
                      >
                        THIS ONE CHANGE{' '}
                        <span style={{ color: draft.primaryColor }}>DOUBLED</span> OUR REACH
                      </p>
                    </div>

                    {draft.watermarkEnabled && draft.logoKey && (
                      <img
                        src={localFileUrl(draft.logoKey)}
                        alt=""
                        className="absolute object-contain"
                        style={{
                          width: `${draft.watermarkScale * 100}%`,
                          opacity: draft.watermarkOpacity,
                          ...positionStyle(draft.watermarkPosition),
                        }}
                      />
                    )}
                  </div>

                  <div className="mt-3 flex gap-1.5">
                    {[draft.primaryColor, draft.secondaryColor, draft.textColor].map((color, i) => (
                      <span
                        key={i}
                        className="h-6 flex-1 rounded border border-border"
                        style={{ backgroundColor: color }}
                        aria-hidden
                      />
                    ))}
                  </div>
                </CardContent>
              </Card>
            </aside>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete "${draft?.name}"?`}
        description="Projects using this kit fall back to your default. Clips already rendered are unchanged."
        confirmLabel="Delete kit"
        destructive
        loading={remove.pending}
        onConfirm={() => void remove.run()}
      />
    </div>
  );
}

function positionStyle(position: string): React.CSSProperties {
  const margin = '4%';
  switch (position) {
    case 'top-left':
      return { top: margin, left: margin };
    case 'top-right':
      return { top: margin, right: margin };
    case 'bottom-left':
      return { bottom: margin, left: margin };
    case 'center':
      return { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' };
    case 'bottom-right':
    default:
      return { bottom: margin, right: margin };
  }
}

function ColorInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex items-center gap-2 rounded-lg border border-input px-2 py-1.5">
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="size-7 cursor-pointer rounded border-0 bg-transparent p-0"
          aria-label={`${label} colour`}
        />
        <input
          value={value}
          onChange={(e) => {
            const next = e.target.value;
            if (/^#[0-9a-fA-F]{0,6}$/.test(next)) onChange(next);
          }}
          className="w-full bg-transparent font-mono text-xs uppercase outline-none"
          maxLength={7}
          aria-label={`${label} hex value`}
        />
      </div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label className="text-xs font-normal text-muted-foreground">{label}</Label>
        <span className="text-xs font-medium tabular">{format(value)}</span>
      </div>
      <Slider value={[value]} min={min} max={max} step={step} onValueChange={([v]) => onChange(v)} aria-label={label} />
    </div>
  );
}
