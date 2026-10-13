'use client';

/**
 * What the AI understood the whole video to be — the brief every clip was
 * judged against. Shown so a surprising pick can be traced to its reason.
 */
import { BookOpenText, MessageSquareQuote, Mic2, SkipForward, Tags } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import type { ContentBrief } from '@/ai/brief';

export function BriefPanel({ brief }: { brief: ContentBrief }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <BookOpenText className="size-4" />
          What the AI understood
        </CardTitle>
        <CardDescription>
          Read once, from the whole transcript, before any clip was cut. Every clip was judged with this beside it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <p className="text-sm leading-relaxed">{brief.summary}</p>

        {(brief.tone || brief.audience) && (
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {brief.tone && (
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Tone</dt>
                <dd className="mt-1">{brief.tone}</dd>
              </div>
            )}
            {brief.audience && (
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Audience</dt>
                <dd className="mt-1">{brief.audience}</dd>
              </div>
            )}
          </dl>
        )}

        {brief.topics.length > 0 && (
          <Section icon={Tags} title="Topics">
            <div className="flex flex-wrap gap-1.5">
              {brief.topics.map((t) => (
                <Badge key={t} variant="outline">
                  {t}
                </Badge>
              ))}
            </div>
          </Section>
        )}

        {brief.speakers.length > 0 && (
          <Section icon={Mic2} title="Speakers">
            <ul className="space-y-1 text-sm">
              {brief.speakers.map((s) => (
                <li key={s.id}>
                  <span className="font-mono text-xs text-muted-foreground">{s.id}</span> — {s.role}
                </li>
              ))}
            </ul>
          </Section>
        )}

        {brief.callbacks.length > 0 && (
          <Section icon={MessageSquareQuote} title="Callbacks">
            <List items={brief.callbacks} />
          </Section>
        )}

        {brief.skip.length > 0 && (
          <Section icon={SkipForward} title="Left out on purpose">
            <List items={brief.skip} />
          </Section>
        )}
      </CardContent>
    </Card>
  );
}

function Section({ icon: Icon, title, children }: { icon: React.ComponentType<{ className?: string }>; title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <Separator />
      <h3 className="flex items-center gap-2 pt-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className="size-3.5" />
        {title}
      </h3>
      {children}
    </div>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm marker:text-muted-foreground">
      {items.map((i) => (
        <li key={i}>{i}</li>
      ))}
    </ul>
  );
}
