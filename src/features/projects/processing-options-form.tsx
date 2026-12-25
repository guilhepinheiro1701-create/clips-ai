'use client';

/**
 * How a video is cut. What people change every time is on top; the rest is
 * folded. The scoring weights are real controls: they go into the scorer.
 */
import { useEffect, useState } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { formatClock, parseClock } from '@/ai/instructions';
import { Labelled, Panel, Segments, Setting } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input, Textarea } from '@/components/ui/input';
import { Choice } from '@/components/glass/controls';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { CAPTION_PRESETS } from '@/lib/captions/presets';
import { api } from '@/lib/client/api';
import { factorWord, LANGUAGE_OPTIONS } from '@/lib/words';
import { DEFAULT_SCORE_WEIGHTS, DURATION_PRESETS, LONG_DURATION_PRESETS, SCORE_FACTORS, type ProcessingOptions } from '@/types';

const FOCUS = [
  { value: 'auto', label: 'Descobrir sozinho' }, { value: 'podcast', label: 'Podcast' }, { value: 'gameplay', label: 'Jogo' }, { value: 'vlog', label: 'Vlog' },
  { value: 'interview', label: 'Entrevista' }, { value: 'education', label: 'Aula' }, { value: 'motivation', label: 'Motivação' },
  { value: 'entertainment', label: 'Entretenimento' }, { value: 'product', label: 'Produto' },
];
const INTENSITY = {
  strict: 'Poucos clipes, só os mais fortes.',
  balanced: 'O equilíbrio de sempre.',
  broad: 'Mais clipes e mais variedade.',
} as const;

export const ASPECTS = [
  { value: '9:16', label: '9:16', icon: () => <Shape w={9} h={15} /> },
  { value: '1:1', label: '1:1', icon: () => <Shape w={12} h={12} /> },
  { value: '16:9', label: '16:9', icon: () => <Shape w={16} h={9} /> },
] as const;
function Shape({ w, h }: { w: number; h: number }) {
  return <span className="relative inline-block shrink-0 rounded-[3px] border-[1.5px] border-current" style={{ width: w, height: h }} aria-hidden />;
}

export function ProcessingOptionsForm({ value, onChange, disabled, vodMode = null }: {
  value: ProcessingOptions;
  onChange: (next: ProcessingOptions) => void;
  disabled?: boolean;
  /** A stream VOD: the options that mean something different for one. */
  vodMode?: 'shorts' | 'long' | null;
}) {
  const [presets, setPresets] = useState<Array<{ id: string; name: string; kind: string }>>([]);
  useEffect(() => {
    api.get<{ profiles: Array<{ id: string; name: string; kind: string }> }>('/api/learning').then((r) => setPresets(r.profiles)).catch(() => setPresets([]));
  }, []);

  const set = <K extends keyof ProcessingOptions>(key: K, next: ProcessingOptions[K]) => {
    const updated = { ...value, [key]: next };
    // Keep the derived duration bounds in step with the preset.
    if (key === 'durationPreset') {
      const preset = DURATION_PRESETS[next as ProcessingOptions['durationPreset']];
      updated.minDurationSec = preset.min;
      updated.maxDurationSec = preset.max;
    }
    onChange(updated);
  };
  const balance = value.speechActionBalance;

  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-7 disabled:opacity-60">
      <Panel title="O que procurar" className="space-y-4">
        <Labelled label="Peça em palavras, se quiser" htmlFor="opt-instructions" hint="A IA lê isto em cada etapa. Vazio, ela pega os melhores momentos, seja o que for.">
          <Textarea
            id="opt-instructions" rows={2} maxLength={400} className="min-h-[72px]" value={value.instructions ?? ''} onChange={(e) => set('instructions', e.target.value)}
            placeholder={vodMode ? 'Os clutchs e toda vez que o chat enlouquece' : 'As partes em que ele fala do pai'}
          />
        </Labelled>
        <Labelled label="Nomes e termos" htmlFor="opt-vocabulary" hint="Separados por vírgula. A transcrição e os títulos escrevem assim.">
          <Input id="opt-vocabulary" maxLength={400} value={value.vocabulary ?? ''} onChange={(e) => set('vocabulary', e.target.value)} placeholder="Gaules, CBLOL, Valorant" />
        </Labelled>
        {presets.length > 0 && (
          <Labelled label="Aprendizado" htmlFor="opt-preset" hint="Os clipes que você ensinou pesam nas notas e guiam a IA.">
            <Choice id="opt-preset" value={value.learningPreset ?? 'none'} onChange={(v) => set('learningPreset', v === 'none' ? null : v)} options={[{ value: 'none', label: 'Nenhum' }, ...presets.map((p) => ({ value: p.id, label: p.name }))]} />
          </Labelled>
        )}
        {!vodMode && <Timeframe value={value} onChange={onChange} />}
      </Panel>

      <Panel title="Os clipes" className="space-y-5">
        <Labelled
          label={vodMode === 'long' ? 'Quantos vídeos' : 'Quantos clipes'}
          hint={vodMode === 'long' ? 'É o máximo: só fica o que segurou o público, muitas vezes um ou dois.' : vodMode ? 'Automático dá uns dois ou três por hora de live.' : 'Automático segue a duração do vídeo.'}
        >
          <Segments label="Quantidade" value={value.clipCount} onChange={(v) => set('clipCount', v)} options={[{ value: 'auto', label: 'Automático' }, { value: '3', label: '3' }, { value: '5', label: '5' }, { value: '10', label: '10' }]} />
        </Labelled>
        {vodMode === 'long' ? (
          <Labelled label="Duração de cada vídeo" hint="Uma partida ou um react inteiro costuma ter de 10 a 30 minutos.">
            <Segments label="Duração" value={value.longDurationPreset ?? '10-30'} onChange={(v) => set('longDurationPreset', v)} options={(Object.keys(LONG_DURATION_PRESETS) as Array<NonNullable<ProcessingOptions['longDurationPreset']>>).map((k) => ({ value: k, label: LONG_DURATION_PRESETS[k].label }))} />
          </Labelled>
        ) : (
          <Labelled label="Duração">
            <Segments label="Duração" value={value.durationPreset} onChange={(v) => set('durationPreset', v)} options={(Object.keys(DURATION_PRESETS) as Array<ProcessingOptions['durationPreset']>).map((k) => ({ value: k, label: DURATION_PRESETS[k].label }))} />
          </Labelled>
        )}
        <Labelled label="Formato"><Segments label="Formato" value={value.aspectRatio} onChange={(v) => set('aspectRatio', v)} options={ASPECTS} /></Labelled>
        <Labelled label="Seleção" hint={INTENSITY[value.intensity as keyof typeof INTENSITY]}>
          <Segments label="Seleção" value={value.intensity} onChange={(v) => set('intensity', v)} options={[{ value: 'strict', label: 'Rigorosa' }, { value: 'balanced', label: 'Equilibrada' }, { value: 'broad', label: 'Ampla' }]} />
        </Labelled>
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Idioma falado" htmlFor="language"><Choice id="language" value={value.language} onChange={(v) => set('language', v)} options={LANGUAGE_OPTIONS} /></Labelled>
          <Labelled label="Tipo de conteúdo" htmlFor="focus"><Choice id="focus" value={value.focus} onChange={(v) => set('focus', v as ProcessingOptions['focus'])} options={FOCUS} /></Labelled>
        </div>
      </Panel>

      <Panel title="Acabamento" className="space-y-1">
        <Labelled label="Estilo da legenda" htmlFor="caption-preset" className="mb-3">
          <Choice id="caption-preset" value={value.captionPreset} onChange={(v) => set('captionPreset', v)} options={CAPTION_PRESETS.map((p) => ({ value: p.key, label: p.name }))} />
        </Labelled>
        <Setting title="Legenda" detail="Queimada no vídeo. Dá para tirar em cada clipe."><Switch aria-label="Legenda" checked={value.captions ?? true} onCheckedChange={(v) => set('captions', v)} /></Setting>
        <Setting title="Zoom automático" detail="Aproxima nos picos: uma risada, um grito, uma frase forte."><Switch aria-label="Zoom automático" checked={value.autoZoom ?? true} onCheckedChange={(v) => set('autoZoom', v)} /></Setting>
        <Setting title="Cortar pausas" detail="Tira os silêncios e os “éé” de cada clipe. Dá para desfazer no editor."><Switch aria-label="Cortar pausas" checked={value.cutPauses ?? true} onCheckedChange={(v) => set('cutPauses', v)} /></Setting>
        <Setting title="Música de fundo" detail="Baixinha, escolhida pelo clima do momento. Dá para trocar ou tirar no editor."><Switch aria-label="Música de fundo" checked={value.music ?? true} onCheckedChange={(v) => set('music', v)} /></Setting>
        <Setting title="Título na tela" detail="Uma manchete curta fica no vídeo do começo ao fim, como nos clipes campeões."><Switch aria-label="Título na tela" checked={value.headline ?? true} onCheckedChange={(v) => set('headline', v)} /></Setting>
        <Setting title="Usar meu brand kit" detail="Suas cores, fontes e marca d’água."><Switch aria-label="Usar meu brand kit" checked={value.applyBrandKit} onCheckedChange={(v) => set('applyBrandKit', v)} /></Setting>
        {vodMode && (
          <Setting title="IA assiste à live" detail="Um modelo que enxerga percorre a live e marca o que vê na tela. Custa uma chamada a cada poucos minutos."><Switch aria-label="IA assiste à live" checked={value.aiWatch ?? true} onCheckedChange={(v) => set('aiWatch', v)} /></Setting>
        )}
      </Panel>

      <Collapsible className="glass">
        <CollapsibleTrigger className="group flex w-full items-center justify-between gap-3 rounded-2xl p-5 text-left">
          <span>
            <span className="block text-[17px] font-medium leading-[23px]">Avançado</span>
            <span className="mt-0.5 block text-[13px] text-muted-foreground">O peso de cada critério na nota. O padrão serve para quase tudo.</span>
          </span>
          <ChevronDown className="size-5 shrink-0 text-foreground/50 transition-transform group-data-[state=open]:rotate-180" />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-6 px-5 pb-5">
            {!vodMode && (
              <div className="well space-y-3 p-4">
                <Setting
                  title="Fala ou ação"
                  detail={balance === null ? 'Segue o conteúdo: jogo pende para ação, podcast para fala.' : balance < 0.15 ? 'Os clipes saem do que é dito.' : balance > 0.55 ? 'Momento barulhento vira clipe mesmo sem fala.' : 'Mais fala, com espaço para picos no áudio.'}
                >
                  <Segments small label="Fala ou ação" value={balance === null ? 'auto' : 'manual'} onChange={(v) => set('speechActionBalance', v === 'auto' ? null : 0.35)} options={[{ value: 'auto', label: 'Automático' }, { value: 'manual', label: 'Ajustar' }]} />
                </Setting>
                {balance !== null && (
                  <div className="flex items-center gap-4 text-[13px] text-muted-foreground">Fala <Slider aria-label="Fala ou ação" min={0} max={1} step={0.05} value={[balance]} onValueChange={([next]) => set('speechActionBalance', next)} /> Ação</div>
                )}
              </div>
            )}
            <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
              {SCORE_FACTORS.map((factor) => {
                const weight = value.weights[factor] ?? DEFAULT_SCORE_WEIGHTS[factor];
                return (
                  <div key={factor} className="space-y-2.5">
                    <div className="flex justify-between text-[13px]"><span className="text-muted-foreground">{factorWord(factor)}</span><span className="font-medium tabular-nums">{weight.toFixed(1)}</span></div>
                    <Slider aria-label={factorWord(factor)} min={0} max={3} step={0.1} value={[weight]} onValueChange={([next]) => onChange({ ...value, weights: { ...value.weights, [factor]: next } })} />
                  </div>
                );
              })}
            </div>
            <Button variant="ghost" size="sm" onClick={() => onChange({ ...value, weights: { ...DEFAULT_SCORE_WEIGHTS } })}><RotateCcw /> Voltar ao padrão</Button>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </fieldset>
  );
}

/**
 * Only part of the video: from / to, as mm:ss or h:mm:ss. Typed freely and
 * read when the field is left, so "1:3" on the way to "1:30" is not rejected.
 */
function Timeframe({ value, onChange }: { value: ProcessingOptions; onChange: (next: ProcessingOptions) => void }) {
  const shown = (sec: number | null | undefined) => (typeof sec === 'number' ? formatClock(sec) : '');
  const [from, setFrom] = useState(shown(value.rangeStartSec));
  const [to, setTo] = useState(shown(value.rangeEndSec));
  const commit = (key: 'rangeStartSec' | 'rangeEndSec', text: string, reset: (t: string) => void) => {
    const sec = parseClock(text);
    reset(sec === null ? '' : formatClock(sec));
    onChange({ ...value, [key]: sec });
  };
  const bad = typeof value.rangeStartSec === 'number' && typeof value.rangeEndSec === 'number' && value.rangeEndSec <= value.rangeStartSec + 5;
  return (
    <Labelled label="Só uma parte do vídeo" hint={bad ? <span className="text-destructive">O fim precisa vir pelo menos 5 segundos depois do começo. Até lá, vale o vídeo inteiro.</span> : 'Vazio usa o vídeo inteiro.'}>
      <div className="flex items-center gap-2.5 text-[15px] text-muted-foreground">
        <Input aria-label="Começar em" className="w-28 text-center tabular-nums" placeholder="0:00" inputMode="numeric" value={from} onChange={(e) => setFrom(e.target.value)} onBlur={() => commit('rangeStartSec', from, setFrom)} />
        até
        <Input aria-label="Terminar em" className="w-28 text-center tabular-nums" placeholder="o fim" inputMode="numeric" value={to} onChange={(e) => setTo(e.target.value)} onBlur={() => commit('rangeEndSec', to, setTo)} />
      </div>
    </Labelled>
  );
}
