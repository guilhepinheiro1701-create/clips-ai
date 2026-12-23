'use client';

/** The controls a settings pane is made of, each with its name and, where it moves, its value. */
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { Setting } from '.';

export function Choice({ id, value, onChange, options, disabled, label }: {
  id?: string; value: string; onChange: (value: string) => void; options: ReadonlyArray<{ value: string; label: React.ReactNode }>; disabled?: boolean; label?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

export function Slide({ label, value, min, max, step = 1, format = String, onChange, onCommit, disabled, className }: {
  label: string; value: number; min: number; max: number; step?: number; format?: (v: number) => string;
  onChange: (value: number) => void; onCommit?: (value: number) => void; disabled?: boolean; className?: string;
}) {
  return (
    <div className={cn('space-y-3', className)}>
      <p className="flex items-baseline justify-between gap-3 text-[15px] leading-[21px]"><span>{label}</span><span className="shrink-0 tabular-nums text-muted-foreground">{format(value)}</span></p>
      <Slider value={[value]} min={min} max={max} step={step} disabled={disabled} onValueChange={([v]) => onChange(v!)} onValueCommit={onCommit && (([v]) => onCommit(v!))} aria-label={label} />
    </div>
  );
}

export function Toggle({ title, detail, checked, onChange, disabled }: { title: string; detail?: React.ReactNode; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return <Setting title={title} detail={detail}><Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={title} /></Setting>;
}

/** `<input type="color">` only takes six digits. */
function sixDigits(value: string): string {
  let hex = (value || '').replace('#', '');
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join('');
  return `#${/^[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : 'ffffff'}`;
}

/** A colour: the round swatch opens the picker, the text takes a hex code. */
export function Colour({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="flex min-h-11 items-center gap-3">
      <label className="relative size-9 shrink-0 cursor-pointer overflow-hidden rounded-full shadow-[inset_0_0_0_1.5px_rgb(255_255_255/.25)]" style={{ backgroundColor: sixDigits(value) }}>
        <input type="color" value={sixDigits(value)} onChange={(e) => onChange(e.target.value)} aria-label={label} className="absolute inset-0 size-full cursor-pointer opacity-0" />
      </label>
      <span className="min-w-0 flex-1 truncate text-[15px]">{label}</span>
      <Input value={value.toUpperCase()} maxLength={7} aria-label={`${label}, código`} onChange={(e) => /^#[0-9a-f]{0,6}$/i.test(e.target.value) && onChange(e.target.value.toLowerCase())} className="h-10 w-[104px] px-3 text-center text-[13px] tabular-nums" />
    </div>
  );
}

/** One of a few pictures to choose from, with its name under it. */
export function Tile({ on, label, children, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { on: boolean; label: React.ReactNode }) {
  return (
    <button
      type="button" aria-pressed={on}
      className={cn('press flex min-w-0 flex-col items-center gap-2 rounded-xl px-2 py-3 text-center text-[13px] font-medium leading-[17px]', on ? 'bg-primary/15 text-tint shadow-[inset_0_0_0_1.5px_oklch(0.74_0.15_var(--hue))]' : 'bg-foreground/[0.06] text-muted-foreground hover:bg-foreground/10 hover:text-foreground', className)}
      {...props}
    >
      {children}
      <span>{label}</span>
    </button>
  );
}
