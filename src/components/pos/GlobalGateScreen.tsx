// GlobalGateScreen.tsx - La caja se detiene hasta resolver la factura global del
// día anterior (2.6.0).
//
// Operaciones (vía Sistemas, 8-dic-2026): «a las 11 am no los deje avanzar hasta
// que terminen la facturación del día anterior, y si aún no la tienen y no la van
// a hacer… que pongan el motivo por escrito de por qué no se va a realizar».
//
// Sustituye el CUERPO del POS (el encabezado sigue vivo: impresora, checador,
// actualizar). Dos salidas: emitir la factura global de ese día o dejar el
// motivo por escrito. Se libera sola cuando el servidor deja de pedirla.

import { useState } from 'react';
import { FileText, Loader2, PenLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { posApi } from '@/lib/posApi';
import {
  WAIVER_NAME_MAX,
  WAIVER_REASON_MAX,
  gateCannotEmitReason,
  gateDayOfText,
  gateDayShort,
  waiverFormProblems,
  type GlobalGate,
  type GlobalGateDay,
} from '@/lib/globalGate';

interface GlobalGateScreenProps {
  gate: GlobalGate & { day: GlobalGateDay };
  branchName: string;
  currencySymbol: string;
  /** Interruptor «Facturación» de esta caja. */
  invoicingEnabled: boolean;
  /** Abre la factura global de ese día (el mismo diálogo de siempre). */
  onEmit: () => void;
  /** Guarda el motivo; lanza con el mensaje del servidor si no se pudo. */
  onSaveWaiver: (input: { reason: string; capturedByName: string }) => Promise<void>;
}

export function GlobalGateScreen({
  gate,
  branchName,
  currencySymbol,
  invoicingEnabled,
  onEmit,
  onSaveWaiver,
}: GlobalGateScreenProps) {
  const { day } = gate;
  const cannotEmit = gateCannotEmitReason(day, invoicingEnabled);
  // Si la caja no puede emitir, la única salida es el motivo: se abre de una vez.
  const [writing, setWriting] = useState(cannotEmit !== null);
  const [reason, setReason] = useState('');
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problems = waiverFormProblems(reason, name);
  const formOpen = writing || cannotEmit !== null;

  const save = async () => {
    setTouched(true);
    if (problems.reason || problems.name || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSaveWaiver({ reason: reason.trim(), capturedByName: name.trim() });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'No se pudo guardar el motivo. Intenta de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full w-full overflow-y-auto bg-muted/40">
      <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center gap-5 p-6">
        <div className="rounded-xl border-2 border-amber-400 bg-card p-6 shadow-sm">
          <div className="flex items-start gap-4">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <FileText strokeWidth={1.5} className="size-6" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
                La caja está detenida
              </p>
              <h1 className="mt-0.5 text-2xl font-bold text-foreground">
                Falta la factura global {gateDayShort(day.localDate, gate.localDate)}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {branchName}. Desde las {gate.hour} no se puede vender hasta emitir la factura global{' '}
                {gateDayOfText(day.localDate, gate.localDate)}, o dejar por escrito por qué no se va a facturar.
              </p>
            </div>
          </div>

          {(day.total > 0 || day.ticketCount > 0) && (
            <div className="mt-5 flex items-center justify-between rounded-lg bg-muted px-4 py-3">
              <span className="text-sm text-muted-foreground">Falta por facturar</span>
              <span className="text-right">
                <span className="block text-xl font-bold tabular-nums text-foreground">
                  {posApi.formatCurrency(day.total, currencySymbol)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {day.ticketCount === 1 ? '1 ticket' : `${day.ticketCount} tickets`}
                </span>
              </span>
            </div>
          )}

          {cannotEmit ? (
            <p className="mt-5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {cannotEmit} Para seguir vendiendo, escribe abajo el motivo.
            </p>
          ) : (
            <div className="mt-5 flex flex-wrap gap-3">
              <Button type="button" size="lg" onClick={onEmit} className="flex-1">
                <FileText className="size-4" />
                Emitir la factura global
              </Button>
              {!formOpen && (
                <Button type="button" size="lg" variant="outline" onClick={() => setWriting(true)} className="flex-1">
                  <PenLine className="size-4" />
                  No se va a facturar ese día
                </Button>
              )}
            </div>
          )}

          {formOpen && (
            <div className="mt-5 space-y-4 border-t pt-5">
              <div>
                <p className="text-sm font-semibold text-foreground">Motivo por el que no se va a facturar</p>
                <p className="text-xs text-muted-foreground">
                  Queda registrado con tu nombre, la fecha y lo que faltaba por facturar. Lo ve Contabilidad.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gate-reason">Motivo</Label>
                <Textarea
                  id="gate-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={WAIVER_REASON_MAX}
                  rows={3}
                  placeholder="Ej. Contabilidad pidió esperar: la venta a gobierno se factura aparte."
                  autoFocus
                />
                {touched && problems.reason && <p className="text-xs text-destructive">{problems.reason}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gate-name">Tu nombre</Label>
                <Input
                  id="gate-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={WAIVER_NAME_MAX}
                  placeholder="Nombre y apellido de quien lo captura"
                />
                {touched && problems.name && <p className="text-xs text-destructive">{problems.name}</p>}
              </div>
              {error && (
                <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap gap-3">
                <Button type="button" onClick={() => void save()} disabled={saving}>
                  {saving && <Loader2 className="size-4 animate-spin" />}
                  Guardar motivo y continuar
                </Button>
                {cannotEmit === null && (
                  <Button type="button" variant="ghost" onClick={() => setWriting(false)} disabled={saving}>
                    Cancelar
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>

        <p className="text-center text-xs text-muted-foreground">
          La caja se libera sola al emitir la factura o al guardar el motivo. Con el motivo guardado, la factura se puede
          emitir después desde «Global», en Ventas recientes.
        </p>
      </div>
    </div>
  );
}

// ============================================================================
// AVISO PREVIO (antes de la hora)
// ============================================================================

interface GlobalGateBannerProps {
  gate: GlobalGate & { day: GlobalGateDay };
  currencySymbol: string;
  invoicingEnabled: boolean;
  onEmit: () => void;
}

/** Franja de aviso: todavía se puede vender, pero a la hora indicada la caja se detiene. */
export function GlobalGateBanner({ gate, currencySymbol, invoicingEnabled, onEmit }: GlobalGateBannerProps) {
  const { day } = gate;
  const canEmit = gateCannotEmitReason(day, invoicingEnabled) === null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
      <FileText className="size-4 shrink-0" strokeWidth={1.75} />
      <span className="min-w-0 flex-1">
        <strong>Falta la factura global {gateDayShort(day.localDate, gate.localDate)}</strong>
        {day.total > 0 ? ` (${posApi.formatCurrency(day.total, currencySymbol)})` : ''}. A las {gate.hour} la caja se detiene
        hasta emitirla o dejar el motivo por escrito.
      </span>
      {canEmit && (
        <Button type="button" size="sm" variant="outline" onClick={onEmit} className="border-amber-400 bg-white text-amber-900 hover:bg-amber-100">
          Emitir ahora
        </Button>
      )}
    </div>
  );
}
