/**
 * What the AI understood the whole video to be: the brief every clip was
 * judged against. Shown so a surprising pick can be traced to its reason.
 */
import type { ContentBrief } from '@/ai/brief';

export function BriefPanel({ brief }: { brief: ContentBrief }) {
  return (
    <div className="glass space-y-6 p-6">
      <div className="space-y-2">
        <p className="max-w-3xl text-[17px] leading-[26px]">{brief.summary}</p>
        <p className="text-[13px] text-foreground/50">Lido uma vez da transcrição inteira, antes de cortar. Todo clipe foi julgado com isto ao lado.</p>
      </div>
      <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
        {brief.tone && <Part title="Tom">{brief.tone}</Part>}
        {brief.audience && <Part title="Público">{brief.audience}</Part>}
        {brief.topics.length > 0 && (
          <Part title="Assuntos"><span className="flex flex-wrap gap-2">{brief.topics.map((t) => <span key={t} className="rounded-full bg-foreground/[0.08] px-3 py-1 text-[13px]">{t}</span>)}</span></Part>
        )}
        {brief.speakers.length > 0 && <Part title="Quem fala"><List items={brief.speakers.map((s) => `${s.id}: ${s.role}`)} /></Part>}
        {brief.callbacks.length > 0 && <Part title="Piadas que voltam"><List items={brief.callbacks} /></Part>}
        {brief.skip.length > 0 && <Part title="Deixado de fora de propósito"><List items={brief.skip} /></Part>}
      </div>
    </div>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <h3 className="text-[13px] font-medium text-muted-foreground">{title}</h3>
      <div className="text-[15px] leading-[22px]">{children}</div>
    </div>
  );
}

function List({ items }: { items: string[] }) {
  return <ul className="space-y-1">{items.map((i) => <li key={i}>{i}</li>)}</ul>;
}
