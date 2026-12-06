'use client';

/**
 * Which AI reads the transcript, picks the clips and writes their titles
 * (src/ai/engine.ts): Ollama on this server (and which of its models), a
 * second Ollama-style server such as juntosVRAM, or Claude / ChatGPT by API
 * key. A key is sent once and never shown again.
 */
import { useCallback, useEffect, useState } from 'react';
import { BrainCircuit, KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/client/api';
import { useAsync } from '@/hooks/use-async';

type Engine = 'main' | 'alt' | 'anthropic' | 'openai';

interface EngineOption {
  id: Engine;
  label: string;
  model: string;
  ready: boolean;
  keyFrom?: 'settings' | 'environment' | null;
}

interface EngineData {
  available: boolean;
  model: string;
  defaultModel: string;
  models: string[];
  canChange: boolean;
  engine: Engine;
  options: EngineOption[];
}

function HostedFields({ option, disabled, onSaved }: { option: EngineOption; disabled: boolean; onSaved: (d: EngineData) => void }) {
  const provider = option.id as 'anthropic' | 'openai';
  const [key, setKey] = useState('');
  const [model, setModel] = useState(option.model);
  const save = useAsync(
    (body: { key?: string; model?: string }) => api.patch<EngineData>('/api/settings/engine', { [provider]: body }),
    {
      successMessage: 'Saved.',
      onSuccess: (r) => {
        setKey('');
        onSaved(r as EngineData);
      },
    },
  );
  return (
    <div className="mt-3 grid gap-2 pl-7">
      <div className="flex gap-2">
        <Input
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={option.keyFrom === 'settings' ? 'Key saved. Type a new one to replace it.' : option.keyFrom === 'environment' ? 'Using the key from the environment' : provider === 'anthropic' ? 'sk-ant-…' : 'sk-…'}
          disabled={disabled}
        />
        <Button size="sm" variant="outline" disabled={disabled || !key.trim() || save.pending} onClick={() => void save.run({ key: key.trim() })}>
          <KeyRound className="size-4" />
          Save key
        </Button>
      </div>
      <div className="flex gap-2">
        <Input value={model} onChange={(e) => setModel(e.target.value)} disabled={disabled} aria-label="Model" />
        <Button size="sm" variant="ghost" disabled={disabled || model.trim() === option.model || save.pending} onClick={() => void save.run({ model: model.trim() })}>
          Save model
        </Button>
        {option.keyFrom === 'settings' && (
          <Button size="sm" variant="ghost" disabled={disabled || save.pending} onClick={() => void save.run({ key: '' })}>
            Remove key
          </Button>
        )}
      </div>
    </div>
  );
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
    successMessage: 'AI changed. The next video uses it.',
    onSuccess: (result) => setData(result as EngineData),
  });

  if (!data) return null;
  const locked = !data.canChange;

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2">
          <BrainCircuit className="size-4" />
          AI server
        </CardTitle>
        <CardDescription>
          The model that reads the transcript, picks the clips and writes their titles. With Claude or ChatGPT the
          transcript (and a few frames) is sent to Anthropic or OpenAI, and the use is billed to that API key: a Pro, Max or
          Plus subscription does not cover it (for those, use Settings &gt; MCP).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <RadioGroup value={data.engine} onValueChange={(v) => void choose.run(v as Engine)} disabled={locked || choose.pending} className="gap-3">
          {data.options.map((option) => (
            <div key={option.id} className="rounded-md border p-3">
              <div className="flex items-start gap-3">
                <RadioGroupItem value={option.id} id={`engine-${option.id}`} className="mt-0.5" disabled={!option.ready} />
                <Label htmlFor={`engine-${option.id}`} className="grid flex-1 gap-1 font-normal">
                  <span className="flex items-center gap-2 font-medium">
                    {option.label}
                    {!option.ready && <Badge variant="outline">needs a key</Badge>}
                  </span>
                  <span className="text-xs text-muted-foreground">{option.model}</span>
                </Label>
              </div>
              {option.id === 'main' && data.models.length > 0 && (
                <div className="mt-3 pl-7">
                  <Select value={data.model} onValueChange={(v) => void pickModel.run(v)} disabled={locked || pickModel.pending}>
                    <SelectTrigger aria-label="Ollama model">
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
                </div>
              )}
              {(option.id === 'anthropic' || option.id === 'openai') && (
                <HostedFields option={option} disabled={locked} onSaved={setData} />
              )}
            </div>
          ))}
        </RadioGroup>
        {locked && <p className="text-xs text-muted-foreground">Only an admin can change this.</p>}
      </CardContent>
    </Card>
  );
}
