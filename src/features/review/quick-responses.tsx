'use client';

/**
 * The owner's quick responses: balloons with a title that, tapped, become a
 * note for Claude. The same list as on the phone, edited from either.
 */
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { Chip } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { api, describeError } from '@/lib/client/api';

interface QuickNote {
  id?: string;
  title: string;
  text: string;
}

export function QuickResponses({ busy, onPick }: { busy: boolean; onPick: (text: string) => void }) {
  const [notes, setNotes] = useState<QuickNote[]>([]);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    void api.get<{ notes: QuickNote[] }>('/api/review/quick-notes').then((r) => setNotes(r.notes)).catch(() => {});
  }, []);
  return (
    <div className="flex flex-wrap gap-2">
      {notes.map((n) => <Chip key={n.id ?? n.title} title={n.text} disabled={busy} onClick={() => onPick(n.text)}><Zap className="text-tint" /> {n.title}</Chip>)}
      <Chip onClick={() => setEditing(true)} className="text-muted-foreground">{notes.length ? <Pencil /> : <Plus />} {notes.length ? 'Editar' : 'Criar resposta rápida'}</Chip>
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Respostas rápidas</DialogTitle>
            <DialogDescription>O título aparece no balão. O texto é o que o Claude recebe.</DialogDescription>
          </DialogHeader>
          <Editor notes={notes} onSaved={(next) => { setNotes(next); setEditing(false); }} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Editor({ notes, onSaved }: { notes: QuickNote[]; onSaved: (notes: QuickNote[]) => void }) {
  const [list, setList] = useState<QuickNote[]>(notes.length ? notes : [{ title: '', text: '' }]);
  const [saving, setSaving] = useState(false);
  const set = (i: number, change: Partial<QuickNote>) => setList((l) => l.map((n, x) => (x === i ? { ...n, ...change } : n)));
  const move = (i: number, by: number) =>
    setList((l) => {
      const next = [...l];
      const [one] = next.splice(i, 1);
      next.splice(i + by, 0, one!);
      return next;
    });
  const save = async () => {
    setSaving(true);
    try {
      onSaved((await api.put<{ notes: QuickNote[] }>('/api/review/quick-notes', { notes: list.filter((n) => n.title.trim() || n.text.trim()) })).notes);
      toast.success('Respostas salvas');
    } catch (err) {
      toast.error(describeError(err).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <div className="-mr-2 max-h-[52dvh] space-y-3 overflow-y-auto pr-2">
        {list.map((n, i) => (
          <div key={n.id ?? `new-${i}`} className="well space-y-2 p-3">
            <div className="flex items-center gap-1">
              <Input value={n.title} maxLength={40} onChange={(e) => set(i, { title: e.target.value })} placeholder="Título do balão" aria-label="Título" className="h-11" />
              <Button size="icon-sm" variant="ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Subir"><ArrowUp /></Button>
              <Button size="icon-sm" variant="ghost" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label="Descer"><ArrowDown /></Button>
              <Button size="icon-sm" variant="ghost" onClick={() => setList((l) => l.filter((_, x) => x !== i))} aria-label="Apagar"><Trash2 /></Button>
            </div>
            <Textarea value={n.text} maxLength={2000} rows={2} onChange={(e) => set(i, { text: e.target.value })} placeholder="O que pedir ao Claude" aria-label="Texto" className="min-h-[72px]" />
          </div>
        ))}
      </div>
      <Button variant="secondary" onClick={() => setList((l) => [...l, { title: '', text: '' }])}><Plus /> Outra resposta</Button>
      <Button size="lg" loading={saving} onClick={() => void save()}>Salvar</Button>
    </>
  );
}
