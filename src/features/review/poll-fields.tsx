'use client';

/** The poll of a post: up to four options under the caption, which is the question. */
import { Input } from '@/components/ui/input';
import { cleanPoll, POLL_MAX, POLL_OPTION_MAX } from '@/lib/poll';
import type { Platform } from './types';

const NAMES = ['Opção 1', 'Opção 2', 'Opção 3 (opcional)', 'Opção 4 (opcional)'];

/** What is saved: the options filled in, or none while there is only one. */
export const pollToSave = (options: string[]) => cleanPoll(options);

export function PollFields({ platform, value, onChange }: { platform: Platform; value: string[]; onChange: (options: string[]) => void }) {
  const cells = Array.from({ length: POLL_MAX }, (_, i) => value[i] ?? '');
  const alone = cells.filter((c) => c.trim()).length === 1;
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-[13px] leading-[18px] text-muted-foreground">Enquete</legend>
      <div className="grid grid-cols-2 gap-2">
        {cells.map((c, i) => (
          <Input
            key={NAMES[i]} aria-label={`${NAMES[i]} da enquete`} placeholder={NAMES[i]} value={c} maxLength={POLL_OPTION_MAX}
            onChange={(e) => onChange(cells.map((old, k) => (k === i ? e.target.value : old)))}
          />
        ))}
      </div>
      <p className="text-[13px] leading-[18px] text-muted-foreground">
        {alone
          ? 'Falta mais uma opção para a enquete sair.'
          : platform === 'instagram'
            ? 'A legenda é a pergunta. Depois de postada, a enquete não muda.'
            : 'Esta rede não aceita enquete por aplicativo: as opções saem na legenda, pedindo comentário.'}
      </p>
    </fieldset>
  );
}
