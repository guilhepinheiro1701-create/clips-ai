'use client';

/**
 * Which AI server picks and titles the clips, when the install offers two
 * (src/ai/engine.ts). Hidden when there is only one.
 */
import { useCallback, useEffect, useState } from 'react';
import { BrainCircuit } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';

type Engine = 'main' | 'alt';

interface EngineData {
  available: boolean;
  model: string;
  defaultModel: string;
  models: string[];
  canChange: boolean;
  engine: Engine;
  options: Array<{ id: Engine; label: string; model: string }>;
}

export function EngineCard() {
  const [data, setData] = useState<EngineData | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.get<EngineData>('/api/settings/engine'));
    } catch {
      setData(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pickModel = useAsync((model: string) => api.patch<EngineData>('/api/settings/engine', { model }), {
    successMessage: 'Model changed. The next video uses it.',
    onSuccess: (result) => setData(result as EngineData),
  });

  const choose = useAsync((engine: Engine) => api.patch<EngineData>('/api/settings/engine', { engine }), {
    successMessage: 'AI server changed. The next video uses it.',
    onSuccess: (result) => setData(result as EngineData),
  });

  if (!data) return null;

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2">
          <BrainCircuit className="size-4" />
          AI server
        </CardTitle>
        <CardDescription>
          The model that reads the transcript, picks the clips and writes their titles. A video already running keeps
          the one it started with until its next AI step.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {data.models.length > 0 && (
          <div className="space-y-2">
            <Label htmlFor="ollama-model">Ollama model</Label>
            <Select value={data.model} onValueChange={(v) => void pickModel.run(v)} disabled={!data.canChange || pickModel.pending}>
              <SelectTrigger id="ollama-model">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[...new Set([data.defaultModel, ...data.models])].filter(Boolean).map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                    {m === data.defaultModel ? ' (default, measured for this card)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Bigger models judge better and run slower; one that does not fit the graphics card runs partly on the CPU.
            </p>
          </div>
        )}
        {data.available && (
        <RadioGroup
          value={data.engine}
          onValueChange={(value) => void choose.run(value as Engine)}
          disabled={!data.canChange || choose.pending}
          className="gap-3"
        >
          {data.options.map((option) => (
            <div key={option.id} className="flex items-start gap-3 rounded-md border p-3">
              <RadioGroupItem value={option.id} id={`engine-${option.id}`} className="mt-0.5" />
              <Label htmlFor={`engine-${option.id}`} className="grid gap-1 font-normal">
                <span className="font-medium">{option.label}</span>
                <span className="text-muted-foreground text-xs">{option.model}</span>
              </Label>
            </div>
          ))}
        </RadioGroup>
        )}
        {!data.canChange && <p className="text-muted-foreground mt-3 text-xs">Only an admin can change this.</p>}
      </CardContent>
    </Card>
  );
}
