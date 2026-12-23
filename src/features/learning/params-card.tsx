'use client';

/**
 * What a preset sets about the clips themselves (lib/preset-params.ts):
 * length, how many, zoom, and for long videos which parts are left out. One
 * switched off keeps what each project chose.
 */
import { useState } from 'react';
import { Panel, Segments, Status } from '@/components/glass';
import { Slide, Toggle } from '@/components/glass/controls';
import { api } from '@/lib/client/api';
import { PRESET_PARAM_FIELDS, type PresetParams } from '@/lib/preset-params';

/** What a field starts at when it stops following the project. */
const STARTS: Required<PresetParams> = {
  clipMinSec: 25, clipMaxSec: 60, maxClips: 8, minScore: 55, zoomStrength: 'normal', intensity: 'balanced', captions: true, headline: true,
  longMinMin: 8, longMaxMin: 25, longPerActivity: 1, minActivityMin: 6, skipOpening: true, skipClosing: true, skipBreaks: true,
};
const CHOICES: Record<string, string> = { strict: 'Rigorosa', balanced: 'Equilibrada', broad: 'Ampla', off: 'Sem', subtle: 'Leve', normal: 'Normal', strong: 'Forte' };

export function ParamsCard({ presetId, kind, params, onSaved }: { presetId: string; kind: string; params: PresetParams; onSaved: (params: PresetParams) => void }) {
  const [draft, setDraft] = useState<PresetParams>(params);
  const [saving, setSaving] = useState(false);
  const set = async (key: keyof PresetParams, value: unknown) => {
    const next = { ...draft, [key]: value };
    if (value === undefined) delete next[key];
    setDraft(next);
    setSaving(true);
    try {
      onSaved((await api.patch<{ preset: { params: PresetParams } }>(`/api/learning/${presetId}`, { params: next })).preset.params);
    } finally {
      setSaving(false);
    }
  };
  const groups: Array<'shorts' | 'long'> = kind === 'any' ? ['shorts', 'long'] : [kind === 'long' ? 'long' : 'shorts'];
  return groups.map((group) => (
    <Panel key={group} title={group === 'shorts' ? 'Regras dos clipes' : 'Regras dos vídeos longos'} trailing={saving && <Status tone="working">Salvando</Status>} className="space-y-1 px-5 py-3">
      <p className="pb-1 pt-1 text-[13px] leading-[18px] text-muted-foreground">Ligue o que este preset decide. O que fica desligado segue o projeto.</p>
      <div className="grid gap-x-10 xl:grid-cols-2">
        {PRESET_PARAM_FIELDS.filter((f) => f.group === group).map((f) => {
          const value = draft[f.key];
          const on = value !== undefined;
          return (
            <div key={f.key} className="py-1.5">
              <Toggle title={f.label} detail={f.hint} checked={on} onChange={(v) => void set(f.key, v ? STARTS[f.key] : undefined)} />
              {on && f.kind === 'number' && (
                <Slide className="pb-2 pt-1" label="Valor" value={value as number} min={f.min} max={f.max} step={f.step} format={(v) => `${v}${f.unit && ` ${f.unit}`}`} onChange={(v) => setDraft((d) => ({ ...d, [f.key]: v }))} onCommit={(v) => void set(f.key, v)} />
              )}
              {on && f.kind === 'boolean' && (
                <Segments small label={f.label} className="mb-2 mt-1" value={value ? 'yes' : 'no'} onChange={(v) => void set(f.key, v === 'yes')} options={[{ value: 'yes', label: 'Sim' }, { value: 'no', label: 'Não' }]} />
              )}
              {on && f.kind === 'choice' && (
                <Segments small label={f.label} className="mb-2 mt-1" value={value as string} onChange={(v) => void set(f.key, v)} options={f.choices.map((c) => ({ value: c, label: CHOICES[c] ?? c }))} />
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  ));
}
