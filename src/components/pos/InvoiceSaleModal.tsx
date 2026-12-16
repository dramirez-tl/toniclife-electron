// InvoiceSaleModal - Facturar (CFDI nominativa) una venta YA cobrada desde la
// lista de ventas: el cliente decidió "a la mera hora" que sí quiere factura.
//
// Flujo: carga el detalle de la venta + datos fiscales guardados del cliente
// (si no tiene, formulario vacío con su RFC), captura/corrige, y al confirmar
// guarda los datos fiscales (POST /billing/fiscal-data) y timbra
// (POST /pos/sales/:id/stamp). «A otro nombre» no guarda nada en la ficha.
// Regla única del negocio: que NO esté en una
// factura global y que sea del mes natural en curso; el API lo vuelve a
// validar (fail-closed) y aquí se refleja con invoiceEligibility. NUNCA se
// manda acknowledgeGlobal desde el POS.
// Método CFDI (Contabilidad, 3-nov-2026): quien factura elige PUE o PPD; con
// un cobro "Por definir" el API exige PPD (forma 99, complemento después).

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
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
import { posKeys, useFiscalCatalogs, usePosSale } from '@/hooks/usePos';
import { posApi } from '@/lib/posApi';
import { getApiErrorMessage } from '@/lib/apiError';
import { formatDateTime } from '@/lib/date';
import { notifyInvoiceStamped } from '@/lib/invoiceEmail';
import { PosPaymentMethod } from '@/types/pos';
import {
  INVOICE_INELIGIBLE_LABELS,
  invoiceEligibility,
} from '@/lib/invoiceEligibility';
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
import { InvoiceReceiverFields } from './InvoiceReceiverFields';

interface InvoiceSaleModalProps {
  /** Venta a facturar; null = cerrado. */
  saleId: string | null;
  onClose: () => void;
  /** Tras timbrar con éxito (la lista ya se refresca aquí). */
  onStamped?: () => void;
  currencySymbol: string;
  branchTz?: string;
  branchCountryCode?: string;
  invoicingEnabled: boolean;
}

export function InvoiceSaleModal({
  saleId,
  onClose,
  onStamped,
  currencySymbol,
  branchTz,
  branchCountryCode,
  invoicingEnabled,
}: InvoiceSaleModalProps) {
  const open = !!saleId;
  const qc = useQueryClient();
  const {
    data: sale,
    isLoading: loadingSale,
    isFetching: refreshingSale,
  } = usePosSale(saleId ?? undefined, open);
  const { data: catalogs } = useFiscalCatalogs(open);

  const [form, setForm] = useState<InvoiceForm>(emptyInvoiceForm);
  const [paymentMethod, setPaymentMethod] = useState<'PUE' | 'PPD'>('PUE');
  const [loadingFiscal, setLoadingFiscal] = useState(false);
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [stamping, setStamping] = useState(false);

  // Reset al abrir otra venta.
  useEffect(() => {
    if (open) {
      setForm(emptyInvoiceForm());
      setPaymentMethod('PUE');
      setPrefilledFor(null);
      setError('');
      setStamping(false);
    }
  }, [open, saleId]);

  // Pre-llenar con los datos fiscales guardados del cliente (una vez por
  // venta). Sin datos (404 / lista vacía): formulario con el RFC de la venta.
  const customerId = sale?.customerId;
  const saleRfc = sale?.customerRfc;
  // Ya se había pedido «a otro nombre» y no se alcanzó a timbrar: se reabre así,
  // para no facturarla por descuido con los datos del cliente.
  const draftReceiver = sale?.invoiceDraftReceiver;
  useEffect(() => {
    if (!open || !saleId || !customerId || prefilledFor === saleId) return;
    // La copia en memoria puede ser de antes del intento «a otro nombre».
    if (refreshingSale) return;
    let cancelled = false;
    setLoadingFiscal(true);
    void (async () => {
      try {
        const rows = await posApi.getCustomerFiscalData(customerId);
        if (cancelled) return;
        setForm(
          withOtherReceiver(
            withSavedFiscalData(emptyInvoiceForm(saleRfc), rows),
            draftReceiver,
          ),
        );
      } catch {
        // Sin red o error del API: el cajero captura a mano.
        if (!cancelled) {
          setForm(withOtherReceiver(emptyInvoiceForm(saleRfc), draftReceiver));
        }
      } finally {
        if (!cancelled) {
          setLoadingFiscal(false);
          setPrefilledFor(saleId);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    open,
    saleId,
    customerId,
    saleRfc,
    draftReceiver,
    prefilledFor,
    refreshingSale,
  ]);

  // PUE por defecto; PPD solo cuando la venta tiene un cobro "Por definir"
  // (el API rechaza PUE ahí). OJO: "T. Credito" (método `credit`) es TARJETA
  // de crédito, cobro recibido en el momento (forma SAT 04), no una venta a
  // crédito: no obliga PPD (el 13-oct-2026 se forzaba y Naucalpan/327 no
  // podían facturar). El cajero puede cambiar a PPD si Contabilidad lo pide.
  // Misma regla que el API: componente "Por definir" con importe > 0; sin
  // filas de cobro (ventas migradas) manda la cabecera de la venta.
  const ppdRequired =
    !!sale &&
    ((sale.payments ?? []).some(
      (p) =>
        p.paymentMethod === PosPaymentMethod.UNDEFINED && Number(p.amount) > 0,
    ) ||
      ((sale.payments ?? []).length === 0 &&
        sale.paymentMethod === PosPaymentMethod.UNDEFINED));
  useEffect(() => {
    if (open) setPaymentMethod(ppdRequired ? 'PPD' : 'PUE');
  }, [open, saleId, ppdRequired]);

  const eligibility = sale
    ? invoiceEligibility({
        sale,
        branchCountryCode,
        branchTz,
        invoicingEnabled,
      })
    : null;
  const complete = isFiscalFormComplete(activeForm(form));
  const canStamp =
    !!sale && !!eligibility?.eligible && complete && !stamping && !loadingFiscal;
  const fmt = (n: number) => posApi.formatCurrency(n, currencySymbol);

  async function handleStamp() {
    if (!sale || !sale.customerId || !canStamp) return;
    setStamping(true);
    setError('');
    try {
      const stamped = await issueInvoice(
        sale.id,
        toInvoiceRequest(form, sale.customerId, paymentMethod),
      );
      // Avisa también si el correo salió o no (el API la manda al timbrar);
      // relee la venta porque la respuesta del timbrado no trae el envío.
      void notifyInvoiceStamped(sale.id, sale.saleNumber, stamped);
      // La lista y el detalle deben reflejar el CFDI de inmediato.
      void qc.invalidateQueries({ queryKey: posKeys.all });
      onStamped?.();
      onClose();
    } catch (err) {
      // El modal queda abierto para corregir y reintentar. La venta se relee:
      // el API guardó a nombre de quién se pidió.
      void qc.invalidateQueries({ queryKey: [...posKeys.all, 'sale', sale.id] });
      setError(
        getApiErrorMessage(
          err,
          'No se pudo timbrar. Revisa los datos fiscales e intenta de nuevo.',
        ),
      );
    } finally {
      setStamping(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !stamping) onClose();
      }}
    >
      <DialogContent
        className="z-[70] max-w-xl max-h-[92vh] overflow-y-auto gap-0 p-0 rounded-2xl"
        overlayClassName="z-[70]"
        showCloseButton={false}
        onInteractOutside={(e) => {
          if (stamping) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (stamping) e.preventDefault();
        }}
      >
        {/* Header */}
        <DialogHeader className="flex-row items-center justify-between space-y-0 px-6 py-4 border-b text-left">
          <div className="flex items-center gap-2">
            <FileText className="size-5 text-primary" />
            <div>
              <DialogTitle className="text-lg font-bold text-foreground">
                Facturar venta
              </DialogTitle>
              <DialogDescription className="text-xs">
                {sale
                  ? `Venta ${sale.saleNumber} · ${formatDateTime(sale.createdAt, branchTz)} · ${fmt(Number(sale.total))}`
                  : 'Cargando venta...'}
              </DialogDescription>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            onClick={() => !stamping && onClose()}
            disabled={stamping}
            aria-label="Cerrar"
          >
            <X className="size-4 text-muted-foreground" />
          </Button>
        </DialogHeader>

        {/* Body */}
        <div className="px-6 py-5 space-y-4">
          {loadingSale || !sale ? (
            <div className="text-sm text-muted-foreground py-6 text-center">
              Cargando venta...
            </div>
          ) : (
            <>
              <div className="text-sm text-muted-foreground">
                Cliente:{' '}
                <span className="text-foreground">
                  {sale.customerName ?? 'Sin cliente'}
                </span>
                {sale.customerNumber ? (
                  <span className="ml-1 font-mono text-xs">
                    #{sale.customerNumber}
                  </span>
                ) : null}
              </div>

              {eligibility && !eligibility.eligible && (
                <Alert variant="destructive">
                  <AlertTriangle />
                  <AlertDescription>
                    {INVOICE_INELIGIBLE_LABELS[eligibility.reason]}
                  </AlertDescription>
                </Alert>
              )}

              {error && (
                <Alert variant="destructive">
                  <AlertTriangle />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              {loadingFiscal ||
              (!!customerId && prefilledFor !== saleId) ? (
                <div className="text-xs text-muted-foreground">
                  Cargando datos fiscales del cliente...
                </div>
              ) : (
                <InvoiceReceiverFields
                  form={form}
                  onChange={setForm}
                  catalogs={catalogs}
                  paymentMethod={paymentMethod}
                  onPaymentMethodChange={setPaymentMethod}
                  ppdRequired={ppdRequired}
                  disabled={stamping || !eligibility?.eligible}
                />
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <DialogFooter className="px-6 py-4 border-t bg-muted/30 rounded-b-2xl">
          <Button variant="outline" onClick={onClose} disabled={stamping}>
            Cancelar
          </Button>
          <Button onClick={handleStamp} disabled={!canStamp}>
            <FileText />
            {stamping ? 'Timbrando...' : 'Timbrar factura'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
