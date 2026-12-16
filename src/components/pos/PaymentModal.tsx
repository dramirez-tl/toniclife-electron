// PaymentModal - Modal de cobro del POS, con seccion de facturacion CFDI.
//
// Flujo:
//   - Metodo de pago unico (efectivo con calculo de cambio, o tarjeta/transfer).
//   - Si hay cliente seleccionado: opcion "requiere factura" -> a nombre del
//     cliente o a otro nombre, y sus datos fiscales (InvoiceReceiverFields).
//   - Al confirmar devuelve { payments, invoice? } a PosScreen, que crea la
//     venta, procesa el pago y (si aplica) timbra (lib/invoiceReceiver).

import { useEffect, useMemo, useState } from 'react';
import { Banknote, CreditCard, ArrowLeftRight, Check, FileText, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { posApi } from '@/lib/posApi';
import { useFiscalCatalogs, usePosCustomerFiscalData } from '@/hooks/usePos';
import {
  activeForm,
  emptyInvoiceForm,
  isFiscalFormComplete,
  toInvoiceRequest,
  withSavedFiscalData,
  type InvoiceForm,
} from '@/lib/invoiceReceiver';
import { InvoiceReceiverFields } from '@/components/pos/InvoiceReceiverFields';
import {
  PosPaymentMethod,
  type CreatePaymentInput,
  type InvoiceRequest,
} from '@/types/pos';

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  total: number;
  currencySymbol: string;
  currencyCode: string;
  /** País de la sucursal (ISO-2). 'MX' = facturación CFDI; otros (US) = QuickBooks (próximamente). */
  branchCountry?: string;
  customerId?: string;
  customerRfc?: string;
  /** Facturación habilitada en esta terminal. false = ocultar "Requiere
   *  factura" (piloto doble captura: la factura se emite en el legacy para
   *  no timbrar dos veces la misma venta ante el SAT). */
  invoicingEnabled?: boolean;
  isProcessing: boolean;
  onConfirm: (
    payments: CreatePaymentInput[],
    invoice?: InvoiceRequest,
  ) => Promise<void> | void;
}

const METHODS: Array<{ method: PosPaymentMethod; label: string }> = [
  { method: PosPaymentMethod.CASH, label: 'Efectivo' },
  { method: PosPaymentMethod.CARD, label: 'T. Debito' },
  { method: PosPaymentMethod.CREDIT, label: 'T. Credito' },
  { method: PosPaymentMethod.TRANSFER, label: 'Transferencia' },
  { method: PosPaymentMethod.MERCADO_PAGO, label: 'Mercado Pago' },
  { method: PosPaymentMethod.CASHBACK, label: 'Cashback' },
  { method: PosPaymentMethod.PROMOTION, label: 'Promocion' },
  { method: PosPaymentMethod.USD_CASH, label: 'USD Efectivo' },
  // "Deposito" se retiró del cobro el 3-nov-2026 (Diego): las ventas viejas con
  // ese método siguen mostrándose en detalle, corte y reportes.
  { method: PosPaymentMethod.UNDEFINED, label: 'Por definir' },
];

const QUICK_AMOUNTS = [50, 100, 200, 500, 1000];

function methodIcon(method: PosPaymentMethod) {
  if (method === PosPaymentMethod.CASH || method === PosPaymentMethod.USD_CASH) {
    return <Banknote className="size-4" />;
  }
  if (method === PosPaymentMethod.TRANSFER) {
    return <ArrowLeftRight className="size-4" />;
  }
  return <CreditCard className="size-4" />;
}

export function PaymentModal({
  isOpen,
  onClose,
  total,
  currencySymbol,
  currencyCode,
  branchCountry,
  customerId,
  customerRfc,
  invoicingEnabled = true,
  isProcessing,
  onConfirm,
}: PaymentModalProps) {
  // México = CFDI (Facturama). Otros países (p. ej. US) no usan CFDI: su
  // facturación (QuickBooks) se habilitará después. Default MX si no llega país.
  const isMx = (branchCountry ?? 'MX').toUpperCase() === 'MX';
  // "USD Efectivo" existe para sucursales MX/Frontera que reciben billetes
  // de dólar (el corte los separa del efectivo en pesos). En una sucursal de
  // EE.UU. el efectivo YA es en dólares — se oculta para evitar confusión.
  const isUs = (branchCountry ?? '').toUpperCase() === 'US';
  const methods = isUs
    ? METHODS.filter((m) => m.method !== PosPaymentMethod.USD_CASH)
    : METHODS;
  const [method, setMethod] = useState<PosPaymentMethod>(PosPaymentMethod.CASH);
  const [received, setReceived] = useState('');
  const [splitMode, setSplitMode] = useState(false);
  const [splitPayments, setSplitPayments] = useState<
    Array<{ method: PosPaymentMethod; amount: string }>
  >([]);
  const [wantsInvoice, setWantsInvoice] = useState(false);
  const [form, setForm] = useState<InvoiceForm>(emptyInvoiceForm);
  const [invoicePaymentMethod, setInvoicePaymentMethod] = useState<
    'PUE' | 'PPD'
  >('PUE');
  const [prefilled, setPrefilled] = useState(false);

  const { data: catalogs } = useFiscalCatalogs(isOpen && wantsInvoice);
  const { data: existingFiscal } = usePosCustomerFiscalData(
    customerId,
    isOpen && wantsInvoice,
  );

  // Reset al abrir.
  useEffect(() => {
    if (isOpen) {
      setMethod(PosPaymentMethod.CASH);
      setReceived('');
      setSplitMode(false);
      setSplitPayments([]);
      setWantsInvoice(false);
      setForm(emptyInvoiceForm(customerRfc));
      setInvoicePaymentMethod('PUE');
      setPrefilled(false);
    }
  }, [isOpen, customerRfc]);

  // Pre-llenar con los datos fiscales guardados del cliente (una vez).
  useEffect(() => {
    if (wantsInvoice && !prefilled && existingFiscal && existingFiscal[0]) {
      setForm((f) => withSavedFiscalData(f, existingFiscal));
      setPrefilled(true);
    }
  }, [wantsInvoice, prefilled, existingFiscal]);

  const fmt = (n: number) => posApi.formatCurrency(n, currencySymbol);
  const isCash =
    method === PosPaymentMethod.CASH || method === PosPaymentMethod.USD_CASH;
  // Cobro "Por definir" (Contabilidad, 3-nov-2026): la factura sale PPD con
  // forma 99 y el complemento de pago se emite al definir el cobro; el API
  // rechaza PUE en ese caso.
  const ppdRequired = splitMode
    ? splitPayments.some(
        (p) =>
          p.method === PosPaymentMethod.UNDEFINED &&
          (parseFloat(p.amount) || 0) > 0,
      )
    : method === PosPaymentMethod.UNDEFINED;
  // Al poner o quitar "Por definir" el método CFDI sigue al cobro: PPD forzado
  // mientras haya cobro por definir, PUE al quitarlo (el cajero puede volver a
  // elegir PPD a mano después).
  useEffect(() => {
    setInvoicePaymentMethod(ppdRequired ? 'PPD' : 'PUE');
  }, [ppdRequired]);

  const receivedNum = useMemo(() => {
    const n = parseFloat(received);
    return Number.isFinite(n) ? n : 0;
  }, [received]);
  const change = useMemo(
    () => Math.max(0, receivedNum - total),
    [receivedNum, total],
  );

  const fiscalComplete =
    !wantsInvoice || isFiscalFormComplete(activeForm(form));

  // Multi-pago: la suma de los pagos debe igualar el total exacto.
  const splitTotal = useMemo(
    () =>
      splitPayments.reduce((s, p) => s + (parseFloat(p.amount) || 0), 0),
    [splitPayments],
  );
  const splitRemaining = total - splitTotal;
  const splitOk = Math.abs(splitRemaining) < 0.01;

  const canConfirm =
    (splitMode ? splitOk : isCash ? receivedNum >= total : true) &&
    fiscalComplete &&
    !isProcessing;

  function enterSplitMode() {
    // Inicia con un pago en efectivo por el total; el cajero ajusta.
    setSplitPayments([
      { method: PosPaymentMethod.CASH, amount: total.toFixed(2) },
    ]);
    setSplitMode(true);
  }

  function addSplitRow() {
    const rem = total - splitTotal;
    setSplitPayments((rows) => [
      ...rows,
      {
        method: PosPaymentMethod.CARD,
        amount: rem > 0 ? rem.toFixed(2) : '',
      },
    ]);
  }

  function updateSplitRow(
    idx: number,
    patch: Partial<{ method: PosPaymentMethod; amount: string }>,
  ) {
    setSplitPayments((rows) =>
      rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)),
    );
  }

  function removeSplitRow(idx: number) {
    setSplitPayments((rows) => rows.filter((_, i) => i !== idx));
  }

  function handleConfirm() {
    if (!canConfirm || isProcessing) return;

    let payments: CreatePaymentInput[];
    if (splitMode) {
      payments = splitPayments
        .filter((p) => (parseFloat(p.amount) || 0) > 0)
        .map((p) => ({
          paymentMethod: p.method,
          amount: parseFloat(p.amount),
        }));
    } else {
      payments = [
        {
          paymentMethod: method,
          amount: total,
          ...(isCash ? { amountReceived: receivedNum } : {}),
        },
      ];
    }

    let invoice: InvoiceRequest | undefined;
    if (wantsInvoice && customerId && invoicingEnabled) {
      invoice = toInvoiceRequest(form, customerId, invoicePaymentMethod);
    }
    void onConfirm(payments, invoice);
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !isProcessing) onClose();
      }}
    >
      <DialogContent
        className="max-w-xl max-h-[92vh] overflow-y-auto gap-0 p-0 rounded-2xl"
        showCloseButton={false}
        onInteractOutside={(e) => {
          if (isProcessing) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (isProcessing) e.preventDefault();
        }}
      >
        {/* Header */}
        <DialogHeader className="flex-row items-center justify-between space-y-0 px-6 py-4 border-b text-left">
          <div>
            <DialogTitle className="text-lg font-bold text-foreground">
              Cobrar venta
            </DialogTitle>
            <DialogDescription className="text-xs">
              Selecciona el metodo de pago
            </DialogDescription>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            onClick={() => !isProcessing && onClose()}
            disabled={isProcessing}
            aria-label="Cerrar"
          >
            <X className="size-4 text-muted-foreground" />
          </Button>
        </DialogHeader>

        {/* Total */}
        <div className="px-6 py-4 bg-primary/5 border-b text-center">
          <div className="text-xs text-muted-foreground uppercase tracking-wide">
            Total a cobrar
          </div>
          <div className="text-3xl font-bold text-primary tabular-nums">
            {fmt(total)}{' '}
            <span className="text-sm font-normal text-muted-foreground">
              {currencyCode}
            </span>
          </div>
        </div>

        {/* Metodos */}
        <div className="px-6 py-4">
          {/* --- Pago simple --- */}
          {!splitMode && (
            <>
              <div className="grid grid-cols-3 gap-2">
                {methods.map((m) => (
                  <Button
                    key={m.method}
                    type="button"
                    variant="outline"
                    onClick={() => setMethod(m.method)}
                    disabled={isProcessing}
                    className={cn(
                      'flex h-auto flex-col items-center gap-1 rounded-xl px-2 py-3 text-xs font-medium',
                      method === m.method &&
                        'border-primary bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary',
                    )}
                  >
                    {methodIcon(m.method)}
                    {m.label}
                  </Button>
                ))}
              </div>

              {/* Efectivo: monto recibido + cambio */}
              {isCash && (
                <div className="mt-4 space-y-3">
                  <div className="space-y-1">
                    <Label className="text-sm">Monto recibido</Label>
                    <Input
                      type="number"
                      inputMode="decimal"
                      value={received}
                      onChange={(e) => setReceived(e.target.value)}
                      placeholder="0.00"
                      className="text-lg text-right tabular-nums h-12"
                      autoFocus
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setReceived(total.toFixed(2))}
                    >
                      Exacto
                    </Button>
                    {QUICK_AMOUNTS.map((amt) => (
                      <Button
                        key={amt}
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setReceived(String(amt))}
                      >
                        {fmt(amt)}
                      </Button>
                    ))}
                  </div>
                  <div className="flex justify-between items-baseline rounded-lg bg-muted/50 px-4 py-2.5">
                    <span className="text-sm text-muted-foreground">
                      Cambio
                    </span>
                    <span
                      className={cn(
                        'text-xl font-bold tabular-nums',
                        receivedNum >= total
                          ? 'text-emerald-600'
                          : 'text-muted-foreground',
                      )}
                    >
                      {fmt(change)}
                    </span>
                  </div>
                  {receivedNum > 0 && receivedNum < total && (
                    <p className="text-xs text-destructive">
                      El monto recibido no cubre el total.
                    </p>
                  )}
                </div>
              )}

              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={enterSplitMode}
                disabled={isProcessing}
                className="mt-3 h-auto p-0 text-xs"
              >
                Dividir en varios metodos de pago
              </Button>
            </>
          )}

          {/* --- Multi-pago --- */}
          {splitMode && (
            <div className="space-y-3">
              {splitPayments.map((row, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <Select
                    value={row.method}
                    onValueChange={(v) =>
                      updateSplitRow(idx, { method: v as PosPaymentMethod })
                    }
                    disabled={isProcessing}
                  >
                    <SelectTrigger className="w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {methods.map((m) => (
                        <SelectItem key={m.method} value={m.method}>
                          {m.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    type="number"
                    inputMode="decimal"
                    value={row.amount}
                    onChange={(e) =>
                      updateSplitRow(idx, { amount: e.target.value })
                    }
                    placeholder="0.00"
                    className="flex-1 text-right tabular-nums"
                    disabled={isProcessing}
                  />
                  {splitPayments.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeSplitRow(idx)}
                      disabled={isProcessing}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-4" />
                    </Button>
                  )}
                </div>
              ))}

              <div className="flex items-center justify-between">
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={addSplitRow}
                  disabled={isProcessing}
                  className="h-auto p-0 text-xs"
                >
                  + Agregar metodo de pago
                </Button>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => setSplitMode(false)}
                  disabled={isProcessing}
                  className="h-auto p-0 text-xs text-muted-foreground"
                >
                  Volver a pago simple
                </Button>
              </div>

              <div
                className={cn(
                  'flex items-center justify-between rounded-lg px-4 py-2.5 text-sm',
                  splitOk
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-muted/60 text-muted-foreground',
                )}
              >
                <span>
                  Ingresado {fmt(splitTotal)} de {fmt(total)}
                </span>
                <span className="font-bold tabular-nums">
                  {splitOk
                    ? 'Completo'
                    : splitRemaining > 0
                      ? `Falta ${fmt(splitRemaining)}`
                      : `Sobra ${fmt(-splitRemaining)}`}
                </span>
              </div>
            </div>
          )}

          {/* Facturación fuera de México (US): CFDI no aplica; QuickBooks próximamente */}
          {!isMx && (
            <div className="mt-4 border-t pt-4">
              <div className="flex items-start gap-2 rounded-md bg-muted/50 p-3 text-sm">
                <FileText className="size-4 text-primary mt-0.5 shrink-0" />
                <div className="text-muted-foreground">
                  <p className="font-medium text-foreground">Facturación</p>
                  <p>
                    La factura CFDI solo aplica en México. La facturación electrónica
                    de esta sucursal (QuickBooks) estará disponible próximamente.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Facturacion deshabilitada en esta terminal (piloto doble captura):
              la factura se emite en el sistema anterior, NO aqui (evita CFDI
              duplicado ante el SAT sobre la misma venta). */}
          {isMx && !invoicingEnabled && (
            <div className="mt-4 border-t pt-4">
              <div className="flex items-start gap-2 rounded-md bg-muted/50 p-3 text-sm">
                <FileText className="size-4 text-primary mt-0.5 shrink-0" />
                <div className="text-muted-foreground">
                  <p className="font-medium text-foreground">Facturación</p>
                  <p>
                    La facturación está deshabilitada en esta terminal. Si el
                    cliente requiere factura, emítela en el sistema anterior
                    (evita timbrar dos veces la misma venta).
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Facturacion CFDI — solo México, con cliente y facturación habilitada */}
          {isMx && invoicingEnabled && customerId && (
            <div className="mt-4 border-t pt-4">
              <Label className="flex items-center gap-2 text-sm font-medium text-foreground">
                <Checkbox
                  checked={wantsInvoice}
                  onCheckedChange={(c) => setWantsInvoice(c === true)}
                />
                <FileText className="size-4 text-primary" />
                Requiere factura (CFDI)
              </Label>

              {wantsInvoice && (
                <div className="mt-3">
                  <InvoiceReceiverFields
                    form={form}
                    onChange={setForm}
                    catalogs={catalogs}
                    paymentMethod={invoicePaymentMethod}
                    onPaymentMethodChange={setInvoicePaymentMethod}
                    ppdRequired={ppdRequired}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <DialogFooter className="px-6 py-4 border-t bg-muted/30 rounded-b-2xl">
          <Button variant="outline" onClick={onClose} disabled={isProcessing}>
            Cancelar
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={!canConfirm || isProcessing}
            size="lg"
          >
            <Check />
            {isProcessing ? 'Procesando...' : `Confirmar pago ${fmt(total)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
