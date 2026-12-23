'use client';

/**
 * Who does the thinking: the AI that reads the transcript and picks clips
 * (src/ai/engine.ts), Claude over MCP, and what the clip finder has learned
 * from the owner. A key or token is sent or shown once and never again.
 */
import { useState } from 'react';
import { Copy, KeyRound, Power, RefreshCw, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { InlineError } from '@/components/common/error-state';
import { Panel, Status } from '@/components/glass';
import { Choice } from '@/components/glass/controls';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/client/api';
import { copyText } from '@/lib/client/clipboard';
import { cn } from '@/lib/utils';
import { useSetting } from './use-setting';

type Engine = 'main' | 'alt' | 'anthropic' | 'openai';
interface EngineOption { id: Engine; label: string; model: string; ready: boolean; keyFrom?: 'settings' | 'environment' | null }
interface EngineData { model: string; defaultModel: string; models: string[]; canChange: boolean; engine: Engine; options: EngineOption[] }

export function EnginePane() {
  const { data, problem, busy, run } = useSetting<EngineData>('/api/settings/engine');
  const save = (change: object, done = 'Salvo') => run(() => api.patch<EngineData>('/api/settings/engine', change), done);
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-72 rounded-2xl" />;
  const locked = !data.canChange || busy;
  return (
    <Panel title="Quem escolhe os clipes" className="space-y-2 p-2.5">
      <div role="radiogroup" aria-label="IA" className="space-y-2">
        {data.options.map((o) => {
          const on = data.engine === o.id;
          return (
            <div key={o.id} className={cn('rounded-xl p-3', on ? 'bg-primary/15' : 'hover:bg-foreground/[0.04]')}>
              <button type="button" role="radio" aria-checked={on} disabled={locked || !o.ready} onClick={() => !on && void save({ engine: o.id }, 'O próximo vídeo usa esta IA')} className="flex w-full items-center gap-3.5 text-left disabled:cursor-default">
                <span className={cn('grid size-6 shrink-0 place-items-center rounded-full border-2', on ? 'border-primary' : 'border-foreground/25')} aria-hidden>{on && <span className="size-3 rounded-full bg-primary" />}</span>
                <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium leading-[21px]">{o.label}</span><span className="block truncate text-[13px] leading-[18px] text-muted-foreground">{o.ready ? o.model : 'Falta a chave'}</span></span>
              </button>
              {o.id === 'main' && data.models.length > 0 && (
                <div className="mt-3 sm:pl-[38px]"><Choice label="Modelo do Ollama" value={data.model} disabled={locked} onChange={(model) => void save({ model }, 'O próximo vídeo usa este modelo')} options={[...new Set([data.defaultModel, ...data.models])].filter(Boolean).map((m) => ({ value: m, label: m === data.defaultModel ? `${m} (padrão)` : m }))} /></div>
              )}
              {(o.id === 'anthropic' || o.id === 'openai') && <Hosted key={`${o.id}-${o.model}`} option={o} locked={locked} onSave={(change) => save({ [o.id]: change })} />}
            </div>
          );
        })}
      </div>
      <p className="px-3 pb-2 pt-1 text-[13px] leading-[18px] text-foreground/50">Com Claude ou ChatGPT por chave, a transcrição e alguns quadros vão para a Anthropic ou a OpenAI, e o uso é cobrado nessa chave. {!data.canChange && 'Só um administrador pode mudar isto.'}</p>
    </Panel>
  );
}

function Hosted({ option: o, locked, onSave }: { option: EngineOption; locked: boolean; onSave: (change: { key?: string; model?: string }) => Promise<boolean> }) {
  const [key, setKey] = useState('');
  const [model, setModel] = useState(o.model);
  return (
    <div className="mt-3 space-y-2.5 sm:pl-[38px]">
      <form className="flex gap-2.5" onSubmit={(e) => { e.preventDefault(); void onSave({ key: key.trim() }).then((ok) => ok && setKey('')); }}>
        <Input type="password" autoComplete="off" aria-label={`Chave de ${o.label}`} value={key} disabled={locked} onChange={(e) => setKey(e.target.value)} placeholder={o.keyFrom === 'settings' ? 'Chave salva. Digite outra para trocar' : o.keyFrom === 'environment' ? 'Usando a chave do servidor' : o.id === 'anthropic' ? 'sk-ant-…' : 'sk-…'} />
        <Button type="submit" variant="secondary" className="h-12" disabled={locked || !key.trim()}><KeyRound /> Salvar</Button>
      </form>
      <form className="flex gap-2.5" onSubmit={(e) => { e.preventDefault(); void onSave({ model: model.trim() }); }}>
        <Input aria-label={`Modelo de ${o.label}`} value={model} disabled={locked} onChange={(e) => setModel(e.target.value)} />
        {model.trim() !== o.model && <Button type="submit" variant="secondary" className="h-12" disabled={locked || !model.trim()}>Usar</Button>}
      </form>
      {o.keyFrom === 'settings' && <Button size="sm" variant="ghost" disabled={locked} onClick={() => void onSave({ key: '' })}>Remover a chave</Button>}
    </div>
  );
}

interface McpData { available: boolean; enabled: boolean; tools: string[] }

export function McpPane() {
  const { data, problem, busy, run } = useSetting<McpData>('/api/settings/mcp');
  const [token, setToken] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-72 rounded-2xl" />;
  if (!data.available) return <Panel><p className="text-[15px] text-muted-foreground">O MCP não está disponível neste servidor.</p></Panel>;
  const url = `${window.location.origin}/api/mcp`;
  const shown = token ?? '<seu token>';
  const desktop = JSON.stringify({ mcpServers: { clipforge: { command: 'npx', args: ['-y', 'mcp-remote', url, '--allow-http', '--header', 'Authorization:${CLIPFORGE_AUTH}'], env: { CLIPFORGE_AUTH: `Bearer ${shown}` } } } }, null, 2);
  const fresh = () => run(async () => { setToken((await api.post<{ token: string }>('/api/settings/mcp')).token); setAsking(false); });
  return (
    <div className="space-y-6">
      <Panel title="Claude no ClipForge" className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Status tone={data.enabled ? 'good' : 'quiet'} className="mr-auto text-[15px]">{data.enabled ? `Ligado, ${data.tools.length} ferramentas` : 'Desligado'}</Status>
          {data.enabled && <Button variant="ghost" disabled={busy} onClick={() => void run(async () => { await api.delete('/api/settings/mcp'); setToken(null); }, 'O token não funciona mais')}>Desligar</Button>}
          <Button disabled={busy} variant={data.enabled ? 'outline' : 'default'} onClick={() => (data.enabled ? setAsking(true) : void fresh())}>{data.enabled ? <RefreshCw /> : <Power />} {data.enabled ? 'Novo token' : 'Ligar'}</Button>
        </div>
        <p className="text-[15px] leading-[21px] text-muted-foreground">O Claude importa links, lê a transcrição, edita, renderiza, manda para a sua revisão e agenda. Peça por exemplo: “importe este vídeo e escolha os 5 melhores clipes”.</p>
      </Panel>
      {token && <Panel title="Seu token" className="space-y-3"><Status tone="warn">Copie agora: ele só aparece esta vez</Status><Snippet label="Token" text={token} /></Panel>}
      {data.enabled && (
        <Panel title="Como conectar" className="space-y-5">
          <Snippet label="Endereço" text={url} />
          <Snippet label="Claude Code" text={`claude mcp add --transport http clipforge ${url} --header "Authorization: Bearer ${shown}"`} />
          <Snippet label="Claude Desktop, em Settings, Developer, Edit config" text={desktop} />
          <p className="text-[13px] leading-[18px] text-foreground/50">O Claude Desktop precisa do Node.js no computador.</p>
        </Panel>
      )}
      <LumiToClaude />
      <ConfirmDialog open={asking} onOpenChange={setAsking} loading={busy} title="Gerar outro token?" description="O token de agora para de funcionar em todo lugar onde você o usa." confirmLabel="Gerar" onConfirm={() => void fresh()} />
    </div>
  );
}

interface RoutineData { connected: boolean; routine: string | null; prompt: string }

/** Requests the owner sends Claude through Lumi: always left in the MCP, and started at once with a routine. */
function LumiToClaude() {
  const { data, problem, busy, run } = useSetting<RoutineData>('/api/agent/claude');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-40 rounded-2xl" />;
  return (
    <Panel title="Pedidos do Lumi para o Claude" className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Status tone={data.connected ? 'good' : 'quiet'} className="mr-auto text-[15px]">{data.connected ? 'O Claude começa na hora' : 'O Claude vê quando você abrir uma conversa'}</Status>
        {data.connected && <Button variant="ghost" disabled={busy} onClick={() => void run(() => api.delete<RoutineData>('/api/agent/claude'), 'Rotina desligada')}>Desligar</Button>}
      </div>
      <p className="text-[15px] leading-[21px] text-muted-foreground">{data.connected ? 'Cada pedido que você confirma no Lumi abre uma sessão no Claude Code, usando a sua assinatura.' : 'Os pedidos ficam na fila do MCP: diga ao Claude “veja os pedidos do Lumi”. Para ele começar sozinho, crie uma rotina:'}</p>
      {!data.connected && (
        <>
          <ol className="list-decimal space-y-2 pl-5 text-[15px] leading-[21px] marker:text-tint">
            <li>Abra <a href="https://claude.ai/code/routines" target="_blank" rel="noreferrer" className="text-tint underline underline-offset-4">claude.ai/code/routines</a> e crie uma rotina com o texto abaixo.</li>
            <li>Nas opções avançadas, ligue o conector do ClipForge.</li>
            <li>Em Trigger, escolha API, copie o endereço e gere o token.</li>
          </ol>
          <Snippet label="Texto da rotina" text={data.prompt} />
          <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void run(() => api.put<RoutineData>('/api/agent/claude', { url: url.trim(), token: token.trim() }), 'Rotina ligada').then((ok) => { if (ok) { setUrl(''); setToken(''); } }); }}>
            <Input aria-label="Endereço da rotina" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.anthropic.com/v1/claude_code/routines/…/fire" />
            <div className="flex gap-2.5">
              <Input type="password" autoComplete="off" aria-label="Token da rotina" value={token} onChange={(e) => setToken(e.target.value)} placeholder="sk-ant-oat01-…" />
              <Button type="submit" variant="secondary" className="h-12" disabled={busy || !url.trim() || !token.trim()}><KeyRound /> Salvar</Button>
            </div>
          </form>
        </>
      )}
    </Panel>
  );
}

function Snippet({ label, text }: { label: string; text: string }) {
  return (
    <div className="space-y-2">
      <p className="flex items-center justify-between gap-3 pl-1 text-[13px] font-medium text-muted-foreground">{label}<Button size="sm" variant="ghost" onClick={() => void copyText(text).then(() => toast.success('Copiado'))}><Copy /> Copiar</Button></p>
      <pre className="well overflow-x-auto p-4 font-mono text-[13px] leading-5">{text}</pre>
    </div>
  );
}

interface Family {
  family: 'video' | 'shorts' | 'long';
  counts: { kept: number; rejected: number; trimmed: number };
  taste: { strength: number; drivers: Array<{ label: string; direction: 1 | -1 }> } | null;
  edges: { startOffset: number; endOffset: number; examples: number } | null;
}
const FAMILY = { video: 'Vídeos', shorts: 'Clipes de live', long: 'Vídeos longos de live' };
const seconds = (n: number) => `${Math.abs(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s`;
const edge = (name: string, sec: number) => (Math.abs(sec) < 0.4 ? null : `${name} ${seconds(sec)} ${sec < 0 ? 'antes' : 'depois'}`);

export function TastePane() {
  const { data, problem, busy, run } = useSetting<{ minimums: { eachSide: number; trims: number }; families: Family[] }>('/api/settings/learning');
  const [asking, setAsking] = useState(false);
  if (problem) return <InlineError message={problem} />;
  if (!data) return <Skeleton className="h-72 rounded-2xl" />;
  const any = data.families.some((f) => f.counts.kept + f.counts.rejected + f.counts.trimmed > 0);
  return (
    <div className="space-y-6">
      <p className="px-1.5 text-[15px] leading-[21px] text-muted-foreground">Renderizar, apagar ou ajustar o corte de um clipe ensina o seu gosto. Os próximos projetos puxam um pouco para esse lado.</p>
      {data.families.map((f) => (
        <Panel key={f.family} title={FAMILY[f.family]} className="space-y-3">
          <Status tone={f.taste || f.edges ? 'good' : 'quiet'}>{f.taste || f.edges ? 'Em uso' : 'Ainda aprendendo'}</Status>
          <p className="text-[15px] leading-[21px]">{f.counts.kept} renderizados, {f.counts.rejected} apagados, {f.counts.trimmed} com corte ajustado</p>
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            {f.taste ? (f.taste.drivers.length ? `Prefere clipes com ${f.taste.drivers.map((d) => `${d.direction > 0 ? 'mais' : 'menos'} ${d.label.toLowerCase()}`).join(', ')}.` : 'As notas puxam para o perfil do que você renderiza.') : `O gosto entra depois de ${data.minimums.eachSide} renderizados e ${data.minimums.eachSide} apagados.`}{' '}
            {f.edges ? `O corte segue o seu: ${[edge('começa', f.edges.startOffset), edge('termina', f.edges.endOffset)].filter(Boolean).join(', ') || 'quase igual ao padrão'}.` : `O corte se adapta depois de ${data.minimums.trims} ajustes.`}
          </p>
        </Panel>
      ))}
      {any && <Button variant="outline" onClick={() => setAsking(true)}><RotateCcw /> Esquecer o que aprendeu</Button>}
      <ConfirmDialog open={asking} onOpenChange={setAsking} destructive loading={busy} title="Esquecer o que aprendeu?" description="O registro dos clipes renderizados, apagados e ajustados é zerado. Seus clipes não mudam." confirmLabel="Esquecer" onConfirm={() => void run(async () => { await api.delete('/api/settings/learning'); setAsking(false); }, 'Tudo zerado')} />
    </div>
  );
}
