'use client';

/**
 * A preset's generation parameters (lib/preset-params.ts): what it sets about
 * the clips themselves — their length, how many, the zoom, and for long
 * videos from a live which parts are left out. A parameter left on "Project"
 * keeps what each project chose.
 */
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { api } from '@/lib/client/api';
import { PRESET_PARAM_FIELDS, type PresetParams } from '@/lib/preset-params';

/** What a field starts at when switched from "Project" to set. */
const STARTS: Required<PresetParams> = {
  clipMinSec: 25,
  clipMaxSec: 60,
  maxClips: 8,
  minScore: 55,
  zoomStrength: 'normal',
  intensity: 'balanced',
  captions: true,
  headline: true,
  longMinMin: 8,
  longMaxMin: 25,
  longPerActivity: 1,
  minActivityMin: 6,
  skipOpening: true,
  skipClosing: true,
  skipBreaks: true,
};

export function ParamsCard({
  presetId,
  kind,
  params,
  onSaved,
}: {
  presetId: string;
  kind: string;
  params: PresetParams;
  onSaved: (params: PresetParams) => void;
}) {
  const [draft, setDraft] = useState<PresetParams>(params);
  const [saving, setSaving] = useState(false);

  const save = async (next: PresetParams) => {
    setDraft(next);
    setSaving(true);
    try {
      const r = await api.patch<{ preset: { params: PresetParams } }>(`/api/learning/${presetId}`, { params: next });
      onSaved(r.preset.params);
    } finally {
      setSaving(false);
    }
  };
  const set = <K extends keyof PresetParams>(key: K, value: PresetParams[K] | undefined) => {
    const next = { ...draft };
    if (value === undefined) delete next[key];
    else next[key] = value;
    void save(next);
  };

  const groups = (kind === 'any' ? ['shorts', 'long'] : [kind === 'long' ? 'long' : 'shorts']) as Array<'shorts' | 'long'>;

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2">
          Generation parameters
          {saving && <Badge variant="secondary" className="text-[10px]">saving</Badge>}
        </CardTitle>
        <CardDescription>
          What projects using this preset get, on top of the neurons. A parameter on &ldquo;Project&rdquo; keeps what each
          project chose.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {groups.map((group) => (
          <div key={group} className="space-y-3">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {group === 'shorts' ? 'Clips' : 'Long videos from a live'}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {PRESET_PARAM_FIELDS.filter((f) => f.group === group).map((f) => {
                const value = draft[f.key];
                const isSet = value !== undefined;
                return (
                  <div key={f.key} className="space-y-2 rounded-lg border border-border p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium">{f.label}</p>
                        <p className="text-xs leading-relaxed text-muted-foreground">{f.hint}</p>
                      </div>
                      <Button
                        size="sm"
                        variant={isSet ? 'secondary' : 'outline'}
                        className="h-6 shrink-0 px-2 text-[11px]"
                        onClick={() => set(f.key, isSet ? undefined : (STARTS[f.key] as never))}
                      >
                        {isSet ? 'Set' : 'Project'}
                      </Button>
                    </div>
                    {isSet && f.kind === 'number' && (
                      <div className="flex items-center gap-3">
                        <Slider
                          min={f.min}
                          max={f.max}
                          step={f.step}
                          value={[value as number]}
                          onValueChange={([v]) => setDraft((d) => ({ ...d, [f.key]: v }))}
                          onValueCommit={([v]) => set(f.key, v as never)}
                        />
                        <span className="w-14 text-right font-mono text-xs">
                          {value as number}
                          {f.unit && ` ${f.unit}`}
                        </span>
                      </div>
                    )}
                    {isSet && f.kind === 'boolean' && (
                      <Switch checked={value as boolean} onCheckedChange={(v) => set(f.key, v as never)} />
                    )}
                    {isSet && f.kind === 'choice' && (
                      <ToggleGroup type="single" value={value as string} onValueChange={(v) => v && set(f.key, v as never)}>
                        {f.choices.map((c) => (
                          <ToggleGroupItem key={c} value={c} className="text-xs capitalize">
                            {c}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
