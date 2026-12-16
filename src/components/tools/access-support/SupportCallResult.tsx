// SupportCallResult.tsx — Cómo terminó la llamada: con un toque queda anotada y el caso avanza.

import { useState } from 'react';
import { CircleCheck, Clock, PhoneMissed, PhoneOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useFinishSupportCall, useUpdateSupportCase } from '@/hooks/useAccessSupport';
import { CALL_RESULT_TOAST, followUpPresets } from '@/lib/accessSupport';
import { getApiErrorMessage } from '@/lib/apiError';
import type { CallResult, SupportCaseDetail, SupportStatus } from '@/types/accessSupport';

const MARKS: { status: SupportStatus; label: string; done: string }[] = [
  { status: 'done', label: 'Completado', done: 'Caso completado' },
  { status: 'pending', label: 'Pendiente', done: 'Quedó en Pendientes' },
  { status: 'to_call', label: 'Por llamar', done: 'Regresó a Por llamar' },
];

export function SupportCallResult({ item: c }: { item: SupportCaseDetail }) {
  const [note, setNote] = useState('');
  const [followUp, setFollowUp] = useState('');
  const finish = useFinishSupportCall(c.customerId);
  const update = useUpdateSupportCase(c.customerId);
  const busy = finish.isPending || update.isPending;
  const text = note.trim();

  const save = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      setNote('');
      setFollowUp('');
      toast.success(done);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'No se pudo guardar. Inténtalo de nuevo.'));
    }
  };
  const end = (result: CallResult) =>
    void save(
      () =>
        finish.mutateAsync({
          result,
          note: text || undefined,
          followUpAt: followUp && result !== 'entered' ? new Date(followUp).toISOString() : undefined,
        }),
      CALL_RESULT_TOAST[result],
    );

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="support-note">Nota (opcional)</Label>
        <Textarea
          id="support-note"
          rows={2}
          maxLength={400}
          placeholder="Qué platicaron o qué falta"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="support-follow-up">Volver a llamar (opcional)</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="support-follow-up"
            type="datetime-local"
            value={followUp}
            onChange={(e) => setFollowUp(e.target.value)}
            className="w-56"
          />
          {followUpPresets().map((p) => (
            <Button key={p.label} type="button" size="sm" variant="ghost" onClick={() => setFollowUp(p.value)}>
              {p.label}
            </Button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(14.5rem,1fr))] gap-2">
        <Button disabled={busy} onClick={() => end('entered')}>
          <CircleCheck /> Ya pudo entrar
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => end('still_pending')}>
          <Clock /> Contestó, sigue pendiente
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => end('no_answer')}>
          <PhoneMissed /> No contestó
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => end('call_later')}>
          <Clock /> Que le llamemos después
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => end('wrong_number')}>
          <PhoneOff /> Número equivocado
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 border-t border-border pt-3 text-sm text-muted-foreground">
        <span className="mr-1">Sin llamada, marcar como:</span>
        {MARKS.filter((m) => m.status !== c.status).map((m) => (
          <Button
            key={m.status}
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void save(() => update.mutateAsync({ status: m.status, note: text || undefined }), m.done)
            }
          >
            {m.label}
          </Button>
        ))}
        {text && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void save(() => update.mutateAsync({ note: text }), 'Nota guardada')}
          >
            Guardar solo la nota
          </Button>
        )}
      </div>
    </div>
  );
}
