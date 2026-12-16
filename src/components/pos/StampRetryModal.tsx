// StampRetryModal - Reintento de timbrado CFDI cuando el timbrado automatico
// falla tras el pago. Permite corregir los datos fiscales y reintentar.
//
// La venta YA esta cobrada; este modal solo gestiona la factura. Si el cajero
// cierra sin lograrlo, la venta queda con requiresInvoice=true y puede
// completarse despues desde "Facturar" en ventas recientes o desde el admin.

import { useEffect, useState } from 'react';
import { X, AlertTriangle, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useFiscalCatalogs, usePosCustomerFiscalData } from '@/hooks/usePos';
import { notifyInvoiceStamped } from '@/lib/invoiceEmail';
import {
  activeForm,
  emptyInvoiceForm,
  isFiscalFormComplete,
  issueInvoice,
  toInvoiceRequest,
  withOtherReceiver,
  withSavedFiscalData,
  type InvoiceForm,
} from '@/lib/invoiceReceiver';
import type { InvoiceRequest } from '@/types/pos';
import { InvoiceReceiverFields } from './InvoiceReceiverFields';

export interface StampRetryState {
  saleId: string;
  saleNumber: string;
  /** Lo que se pidió al cobrar (a nombre del cliente o a otro nombre). */
  invoice: InvoiceRequest;
  /** La venta tiene un cobro "Por definir": el API exige PPD (PUE deshabilitado). */
  ppdRequired?: boolean;
  error: string;
}

interface StampRetryModalProps {
  state: StampRetryState | null;
  onClose: () => void;
  onStamped: () => void;
}

export function StampRetryModal({
  state,
  onClose,
  onStamped,
}: StampRetryModalProps) {
  const { data: catalogs } = useFiscalCatalogs(!!state);
  const [form, setForm] = useState<InvoiceForm | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'PUE' | 'PPD'>('PUE');
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (state) {
      const { fiscalData, invoicePaymentMethod, otherName } = state.invoice;
      setForm(
        otherName
          ? withOtherReceiver(emptyInvoiceForm(), fiscalData)
          : { ...emptyInvoiceForm(), customer: { ...fiscalData } },
      );
      setPaymentMethod(invoicePaymentMethod);
      setError(state.error);
      setRetrying(false);
    }
  }, [state]);

  // Se pidió a otro nombre: los datos del cliente quedan a la mano por si el
  // cajero decide mejor facturarle a él (sin teclearlos).
  const otherName = state?.invoice.otherName === true;
  const { data: savedRows } = usePosCustomerFiscalData(
    state?.invoice.fiscalData.customerId,
    otherName,
  );
  useEffect(() => {
    if (otherName && savedRows) {
      setForm((f) => (f && !f.saved ? withSavedFiscalData(f, savedRows) : f));
    }
  }, [otherName, savedRows]);

  if (!state || !form) return null;

  const complete = isFiscalFormComplete(activeForm(form));

  async function handleRetry() {
    if (!form || !complete || !state) return;
    setRetrying(true);
    setError('');
    try {
      const stamped = await issueInvoice(
        state.saleId,
        toInvoiceRequest(
          form,
          state.invoice.fiscalData.customerId,
          paymentMethod,
        ),
      );
      // Avisa también si el correo salió o no (el API la manda al timbrar);
      // relee la venta porque la respuesta del timbrado no trae el envío.
      void notifyInvoiceStamped(state.saleId, state.saleNumber, stamped);
      onStamped();
      onClose();
    } catch (err) {
      const e = err as { response?: { data?: { message?: string } } };
      setError(
        e.response?.data?.message ||
          'No se pudo timbrar. Revisa los datos fiscales e intenta de nuevo.',
      );
    } finally {
      setRetrying(false);
    }
  }

  return (
    <Dialog
      open={!!state}
      onOpenChange={(open) => {
        if (!open && !retrying) onClose();
      }}
    >
      <DialogContent
        className="max-w-xl max-h-[92vh] overflow-y-auto gap-0 p-0 rounded-2xl"
        showCloseButton={false}
        onInteractOutside={(e) => {
          if (retrying) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (retrying) e.preventDefault();
        }}
      >
        {/* Header */}
        <DialogHeader className="flex-row items-center justify-between space-y-0 px-6 py-4 border-b text-left">
          <div className="flex items-center gap-2">
            <FileText className="size-5 text-primary" />
            <div>
              <DialogTitle className="text-lg font-bold text-foreground">
                Reintentar timbrado
              </DialogTitle>
              <DialogDescription className="text-xs">
                Venta {state.saleNumber} — ya cobrada
              </DialogDescription>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            onClick={() => !retrying && onClose()}
            disabled={retrying}
            aria-label="Cerrar"
          >
            <X className="size-4 text-muted-foreground" />
          </Button>
        </DialogHeader>

        {/* Body */}
        <div className="px-6 py-5 space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <InvoiceReceiverFields
            form={form}
            onChange={(update) => setForm((f) => (f ? update(f) : f))}
            catalogs={catalogs}
            paymentMethod={paymentMethod}
            onPaymentMethodChange={setPaymentMethod}
            ppdRequired={state.ppdRequired === true}
            disabled={retrying}
          />
        </div>

        {/* Footer */}
        <DialogFooter className="px-6 py-4 border-t bg-muted/30 rounded-b-2xl">
          <Button variant="outline" onClick={onClose} disabled={retrying}>
            Dejar pendiente
          </Button>
          <Button onClick={handleRetry} disabled={!complete || retrying}>
            {retrying ? 'Timbrando...' : 'Reintentar timbrado'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
