'use client';

/**
 * Brand kit: colours, a font, a caption style and a logo, put on every clip of
 * a project that asks for it. The picture on the right places the logo exactly
 * where the render does.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ImagePlus, Palette, Plus, Star, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { Chip, Labelled, Panel, RoundClose } from '@/components/glass';
import { Choice, Colour, Slide, Toggle } from '@/components/glass/controls';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { useAsync } from '@/hooks/use-async';
import { CAPTION_FONTS } from '@/lib/captions/presets';
import { api, ApiError, describeError } from '@/lib/client/api';
import { localFileUrl } from '@/lib/client/media';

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
}

const NEW_KIT = {
  primaryColor: '#7c5cff', secondaryColor: '#22d3ee', textColor: '#ffffff', fontFamily: 'Inter',
  watermarkEnabled: false, watermarkPosition: 'bottom-right', watermarkOpacity: 0.8, watermarkScale: 0.12,
};
const POSITIONS = [
  { value: 'top-left', label: 'Em cima, à esquerda' }, { value: 'top-right', label: 'Em cima, à direita' }, { value: 'bottom-left', label: 'Embaixo, à esquerda' },
  { value: 'bottom-right', label: 'Embaixo, à direita' }, { value: 'center', label: 'No centro' },
];
const EDGE = '4%';
const PLACE: Record<string, React.CSSProperties> = {
  'top-left': { top: EDGE, left: EDGE }, 'top-right': { top: EDGE, right: EDGE }, 'bottom-left': { bottom: EDGE, left: EDGE }, 'bottom-right': { bottom: EDGE, right: EDGE },
  center: { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' },
};

export function BrandKitView() {
  const [kits, setKits] = useState<BrandKit[] | null>(null);
  const [styles, setStyles] = useState<Array<{ id: string; name: string }>>([]);
  const [draft, setDraft] = useState<BrandKit | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const load = useCallback(async (keep?: string) => {
    try {
      setError(null);
      const [k, s] = await Promise.all([
        api.get<{ brandKits: BrandKit[] }>('/api/brand-kits'),
        api.get<{ styles: Array<{ id: string; name: string }> }>('/api/caption-styles'),
      ]);
      setKits(k.brandKits);
      setStyles(s.styles);
      setDraft(k.brandKits.find((x) => x.id === keep) ?? k.brandKits.find((x) => x.isDefault) ?? k.brandKits[0] ?? null);
    } catch (err) {
      setError(describeError(err));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const id = draft?.id;
  // The logo is saved on its own, so what is being typed in the rest stays.
  const logoChanged = async () => {
    const { brandKits } = await api.get<{ brandKits: BrandKit[] }>('/api/brand-kits');
    const now = brandKits.find((k) => k.id === id);
    setKits(brandKits);
    if (now) setDraft((d) => d && { ...d, logoKey: now.logoKey, watermarkEnabled: now.watermarkEnabled });
  };
  const save = useAsync(async () => {
    if (!draft) return;
    const { name, isDefault, primaryColor, secondaryColor, textColor, fontFamily, watermarkEnabled, watermarkPosition, watermarkOpacity, watermarkScale, captionStyleId } = draft;
    await api.patch(`/api/brand-kits/${draft.id}`, { name, isDefault, primaryColor, secondaryColor, textColor, fontFamily, watermarkEnabled, watermarkPosition, watermarkOpacity, watermarkScale, captionStyleId });
  }, { successMessage: 'Brand Kit salvo', onSuccess: () => void load(id) });
  const create = useAsync(() => api.post<{ brandKit: BrandKit }>('/api/brand-kits', { ...NEW_KIT, name: `Marca ${(kits?.length ?? 0) + 1}` }), {
    successMessage: 'Brand Kit criado', onSuccess: (r) => void load((r as { brandKit: BrandKit }).brandKit.id),
  });
  const remove = useAsync(() => api.delete(`/api/brand-kits/${id}`), { successMessage: 'Brand Kit apagado', onSuccess: () => { setAsking(false); void load(); } });
  const sendLogo = useAsync(async (logo: File) => {
    const res = await fetch(`/api/brand-kits/${id}/logo`, { method: 'POST', headers: { 'content-type': logo.type }, body: logo });
    if (!res.ok) {
      const why = ((await res.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null)?.error;
      throw new ApiError(why?.message ?? 'O logo não foi enviado.', why?.code ?? 'upload_failed', res.status);
    }
  }, { successMessage: 'Logo enviado', onSuccess: () => void logoChanged() });
  const dropLogo = useAsync(() => api.delete(`/api/brand-kits/${id}/logo`), { successMessage: 'Logo removido', onSuccess: () => void logoChanged() });

  if (error) return <ErrorState title={error.title} message={error.message} onRetry={() => void load()} />;
  if (!kits) return <div className="space-y-6"><Skeleton className="h-10 w-52 rounded-full" /><Skeleton className="h-[480px] rounded-2xl" /></div>;

  const set = (change: Partial<BrandKit>) => setDraft((d) => d && { ...d, ...change });
  const fresh = <Button variant="secondary" loading={create.pending} onClick={() => void create.run()}>{!create.pending && <Plus />} Novo kit</Button>;
  const logo = draft?.logoKey ? localFileUrl(draft.logoKey) : null;

  return (
    <div className="space-y-7">
      <PageHeader title="Brand Kit" description="Cores, letra e logo que entram sozinhos nos clipes dos projetos que usam a sua marca." actions={fresh} />
      {!draft ? <Panel><EmptyState icon={Palette} title="Nenhum Brand Kit" description="Crie um para todos os clipes saírem com a mesma cara." /></Panel> : (
        <>
          {kits.length > 1 && (
            <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 py-0.5">
              {kits.map((k) => (
                <Chip key={k.id} on={k.id === id} onClick={() => setDraft({ ...k })}>
                  <span className="size-3 rounded-full" style={{ backgroundColor: k.primaryColor }} aria-hidden /> {k.name}
                  {k.isDefault && <Star className="fill-current" aria-label="Padrão" />}
                </Chip>
              ))}
            </div>
          )}
          <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_300px]">
            <div className="min-w-0 space-y-7">
              <Panel title="Identidade" className="space-y-5">
                <Labelled label="Nome" htmlFor="kit-name"><Input id="kit-name" value={draft.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} /></Labelled>
                <div className="grid gap-x-8 gap-y-2 xl:grid-cols-2">
                  <Colour label="Principal" value={draft.primaryColor} onChange={(primaryColor) => set({ primaryColor })} />
                  <Colour label="Secundária" value={draft.secondaryColor} onChange={(secondaryColor) => set({ secondaryColor })} />
                  <Colour label="Texto" value={draft.textColor} onChange={(textColor) => set({ textColor })} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Labelled label="Letra das legendas" htmlFor="kit-font">
                    <Choice id="kit-font" value={draft.fontFamily} onChange={(fontFamily) => set({ fontFamily })} options={CAPTION_FONTS.map((f) => ({ value: f.value, label: <span style={{ fontFamily: f.stack }}>{f.label}</span> }))} />
                  </Labelled>
                  <Labelled label="Estilo das legendas" htmlFor="kit-style">
                    <Choice id="kit-style" value={draft.captionStyleId ?? 'none'} onChange={(v) => set({ captionStyleId: v === 'none' ? null : v })} options={[{ value: 'none', label: 'O do projeto' }, ...styles.map((s) => ({ value: s.id, label: s.name }))]} />
                  </Labelled>
                </div>
                <Toggle title="Kit padrão" detail="Já vem escolhido em cada projeto novo." checked={draft.isDefault} onChange={(isDefault) => set({ isDefault })} />
              </Panel>

              <Panel title="Marca d’água" className="space-y-5">
                {logo ? (
                  <div className="well flex items-center gap-4 p-3 pr-4">
                    {/* eslint-disable-next-line @next/next/no-img-element -- the server's own storage route */}
                    <img src={logo} alt="Seu logo" className="size-16 rounded-lg object-contain" />
                    <div className="min-w-0 flex-1"><p className="text-[15px] font-medium leading-[21px]">Seu logo</p><p className="text-[13px] leading-[18px] text-muted-foreground">PNG, JPEG ou WebP, até 5 MB</p></div>
                    {dropLogo.pending ? <Spinner /> : <RoundClose label="Remover o logo" onClick={() => void dropLogo.run()} />}
                  </div>
                ) : (
                  <button type="button" disabled={sendLogo.pending} onClick={() => file.current?.click()} className="press flex w-full flex-col items-center gap-1 rounded-xl border-[1.5px] border-dashed border-foreground/20 px-4 py-8 hover:bg-foreground/[0.04]">
                    {sendLogo.pending ? <Spinner className="size-6" /> : <ImagePlus className="size-6 text-tint" />}
                    <span className="mt-1.5 text-[15px] font-medium">{sendLogo.pending ? 'Enviando…' : 'Enviar o logo'}</span>
                    <span className="text-[13px] text-muted-foreground">PNG, JPEG ou WebP, até 5 MB</span>
                  </button>
                )}
                <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Logo" tabIndex={-1} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void sendLogo.run(f); }} />
                <Toggle title="Mostrar nos clipes" detail={logo ? 'Entra em todo clipe renderizado.' : 'Envie o logo primeiro.'} disabled={!logo} checked={draft.watermarkEnabled} onChange={(watermarkEnabled) => set({ watermarkEnabled })} />
                {draft.watermarkEnabled && logo && (
                  <>
                    <Labelled label="Lugar" htmlFor="kit-position"><Choice id="kit-position" value={draft.watermarkPosition} onChange={(watermarkPosition) => set({ watermarkPosition })} options={POSITIONS} /></Labelled>
                    <Slide label="Opacidade" value={draft.watermarkOpacity} min={0.1} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(watermarkOpacity) => set({ watermarkOpacity })} />
                    <Slide label="Tamanho" value={draft.watermarkScale} min={0.04} max={0.4} step={0.01} format={(v) => `${Math.round(v * 100)}% da largura`} onChange={(watermarkScale) => set({ watermarkScale })} />
                  </>
                )}
              </Panel>
            </div>

            <aside className="space-y-4 lg:sticky lg:top-6">
              <Panel title="Prévia" bare>
                <div className="stage-type relative mx-auto aspect-[9/16] max-w-[300px] overflow-hidden rounded-2xl bg-[radial-gradient(90%_50%_at_50%_30%,oklch(0.42_0.07_var(--hue)),oklch(0.16_0.02_var(--hue)))] shadow-[inset_0_0_0_1px_rgb(255_255_255/.08)]">
                  <p className="absolute inset-x-5 bottom-[22%] text-center text-[22px] font-black leading-tight" style={{ color: draft.textColor, fontFamily: draft.fontFamily, textShadow: '0 2px 8px rgba(0,0,0,0.9)' }}>
                    ESSA JOGADA <span style={{ color: draft.primaryColor }}>MUDOU</span> TUDO
                  </p>
                  {/* eslint-disable-next-line @next/next/no-img-element -- the server's own storage route */}
                  {draft.watermarkEnabled && logo && <img src={logo} alt="" className="absolute object-contain" style={{ width: `${draft.watermarkScale * 100}%`, opacity: draft.watermarkOpacity, ...(PLACE[draft.watermarkPosition] ?? PLACE['bottom-right']) }} />}
                </div>
              </Panel>
              <Button size="lg" className="w-full" loading={save.pending} disabled={!draft.name.trim()} onClick={() => void save.run()}>{!save.pending && <Check />} Salvar</Button>
              {kits.length > 1 && <Button variant="ghost" className="w-full text-destructive hover:text-destructive" onClick={() => setAsking(true)}><Trash2 /> Apagar este kit</Button>}
            </aside>
          </div>
        </>
      )}
      <ConfirmDialog
        open={asking} onOpenChange={setAsking} title={`Apagar “${draft?.name}”?`} description="Os projetos que usam este kit passam a usar o padrão. Os clipes já renderizados não mudam."
        confirmLabel="Apagar" destructive loading={remove.pending} onConfirm={() => void remove.run()}
      />
    </div>
  );
}
