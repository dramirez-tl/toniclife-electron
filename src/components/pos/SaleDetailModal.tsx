// SaleDetailModal - Detalle de una venta + reimpresion de ticket + cancelacion.
// Se abre al hacer click en una venta de la barra lateral de ventas recientes.

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  X,
  Ban,
  Receipt,
  Printer,
  FileText,
  FileDown,
  Mail,
  Send,
  Ticket,
  Truck,
  Copy,
  MessageCircle,
  Crown,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { posKeys, usePosSale, useCancelSale } from '@/hooks/usePos';
import { useStaffSession } from '@/stores/staff-session.store';
import { posApi } from '@/lib/posApi';
import { getApiErrorMessage } from '@/lib/apiError';
import { formatDateTime } from '@/lib/date';
import { canInvoiceSale } from '@/lib/invoiceEligibility';
import type { Sale, SaleEventTicket, SaleItem } from '@/types/pos';
import {
  INVOICE_STATUS_LABELS,
  firstRecipient,
  looksLikeEmail,
} from '@/lib/invoiceEmail';
import { resolveComponentsForLines } from '@/lib/kitComponents';
import {
  buildReceiptTotalsRows,
  savedSaleItemGross,
  savedSaleItemTaxIncluded,
  type ReceiptTotalsRow,
} from '@/lib/receiptTotals';
import {
  formatCouponPercent,
  formatIsoDateDmy,
  membershipPositionLabel,
  membershipStatusLabel,
  toReceiptMembership,
} from '@/lib/membership';
import { toReceiptPromotions } from '@/lib/promoCart';
import { toReceiptSeasonal } from '@/lib/seasonalReceipt';
import { PosSaleStatus, type KitComponent } from '@/types/pos';

interface SaleDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  saleId: string | null;
  currencySymbol: string;
  /** Zona horaria de la sucursal (para mostrar la fecha/hora en su hora local). */
  branchTz?: string;
  /** Datos de la sucursal para la REIMPRESION del ticket. */
  branchName: string;
  ticketName?: string;
  /** Encabezado y pie del ticket de la sucursal (para la reimpresión). */
  ticketHeader?: string;
  ticketFooter?: string;
  /** ISO-2 del país de la sucursal (CFDI solo en MX / FN). */
  branchCountryCode?: string;
  /** Interruptor "Facturación" de la terminal. undefined = apagado. */
  invoicingEnabled?: boolean;
  /** Abre "Facturar" para esta venta (cobrada, sin factura, del mes). */
  onInvoiceSale?: (saleId: string) => void;
  /** MODO STAFF: permite agregar entrega a domicilio a una venta ya cobrada
   *  (capturada sin ella). */
  staffMode?: boolean;
  onAddDelivery?: (sale: Sale) => void;
  /** Texto del botón cuando hay un envío consolidado abierto. */
  attachLabel?: string;
}

/**
 * Importe del renglón tal como lo imprime el ticket (pantalla y reimpresión):
 * con cupón o descuento global, el BRUTO (precio × cantidad, con impuesto),
 * igual que el ticket original de caja — el total guardado ya trae descontada
 * su parte del cupón (regla 29-oct-2026) y es el bloque de totales quien
 * explica el descuento. Sin descuento, el total guardado, como siempre.
 */
function saleLineTotal(sale: Sale, it: SaleItem): number {
  if (it.membershipGift === true || it.promoRole === 'gift') return 0;
  if ((Number(sale.discountAmount) || 0) > 0) {
    return savedSaleItemGross(it, savedSaleItemTaxIncluded(it));
  }
  return Number(it.total);
}

/** Filas del bloque de totales (lib/receiptTotals.ts): misma presentación
 *  que el ticket impreso y el carrito. */
function saleTotalsRows(sale: Sale): ReceiptTotalsRow[] {
  return buildReceiptTotalsRows({
    items: sale.items.map((it) => ({
      quantity: it.quantity,
      unitPrice: Number(it.unitPrice),
      gift: it.membershipGift === true || it.promoRole === 'gift',
      taxIncluded: savedSaleItemTaxIncluded(it),
    })),
    subtotal: Number(sale.subtotal),
    discountAmount: Number(sale.discountAmount) || 0,
    taxAmount: Number(sale.taxAmount),
    total: Number(sale.total),
    couponCode: sale.couponCode,
  });
}

/** Etiqueta en pantalla de una fila de totales. */
function saleRowLabel(row: ReceiptTotalsRow, sale: Sale): string {
  switch (row.kind) {
    case 'discount':
      if (row.code) return `Cupón ${row.code}`;
      return sale.discountReason
        ? `Descuento (${sale.discountReason})`
        : 'Descuento';
    case 'tax':
      return 'Impuestos';
    case 'taxIncluded':
      return 'IVA incluido';
    default:
      return 'Subtotal';
  }
}

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  card: 'T. Debito',
  credit: 'T. Credito',
  transfer: 'Transferencia',
  mercado_pago: 'Mercado Pago',
  deposit: 'Depósito',
  cashback: 'Cashback',
  promotion: 'Promocion',
  usd_cash: 'USD Efectivo',
  mixed: 'Mixto',
  undefined: 'Por definir',
};

export function SaleDetailModal({
  isOpen,
  onClose,
  saleId,
  currencySymbol,
  branchTz,
  branchName,
  ticketName,
  ticketHeader,
  ticketFooter,
  branchCountryCode,
  invoicingEnabled = false,
  onInvoiceSale,
  staffMode = false,
  onAddDelivery,
  attachLabel,
}: SaleDetailModalProps) {
  const { data: sale, isLoading } = usePosSale(saleId ?? undefined, isOpen);
  const qc = useQueryClient();
  const cancelSale = useCancelSale();
  const [showCancel, setShowCancel] = useState(false);
  const [reason, setReason] = useState('');
  const [reprinting, setReprinting] = useState(false);
  // Ticket digital (PDF del ticket de venta).
  const [savingPdf, setSavingPdf] = useState(false);
  // Factura: abrir el PDF y reenviarla por correo (formulario inline).
  const [openingPdf, setOpeningPdf] = useState(false);
  const [showResend, setShowResend] = useState(false);
  const [resendEmail, setResendEmail] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  // Boletos de evento de la venta (vacío si no es venta de evento o el API es
  // anterior); se pueden (re)enviar a otro correo si el del cliente rebotó.
  const [tickets, setTickets] = useState<SaleEventTicket[]>([]);
  const [ticketsEmail, setTicketsEmail] = useState('');
  const [sendingTickets, setSendingTickets] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setShowCancel(false);
      setReason('');
      setShowResend(false);
      setResendEmail('');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !sale?.id) {
      setTickets([]);
      return;
    }
    let cancelled = false;
    posApi
      .getSaleTickets(sale.id)
      .then((list) => {
        if (cancelled) return;
        setTickets(list);
        const known = list.find((t) => t.emailedTo || t.attendeeEmail);
        setTicketsEmail(known?.emailedTo || known?.attendeeEmail || '');
      })
      .catch(() => {
        if (!cancelled) setTickets([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, sale?.id]);

  const busy =
    cancelSale.isPending ||
    reprinting ||
    savingPdf ||
    openingPdf ||
    sendingEmail ||
    sendingTickets;
  const fmt = (n: number) => posApi.formatCurrency(n, currencySymbol);
  // Cancelar ventas: el server exige el permiso pos:manage (lo tienen
  // super_admin, administración, Operaciones y CEDEAS desde el 14-oct-2026);
  // aquí se oculta la opción a sucursales/call center y se les indica cómo
  // solicitarla. Mismos roles que el admin; CEDEAS se sumó el 19-oct-2026.
  const staffUser = useStaffSession((s) => s.user);
  const CANCEL_ROLES = [
    'super_admin',
    'administrador',
    'admin',
    'operaciones',
    'cedeas',
  ];
  const roleAllowsCancel =
    !!staffUser && CANCEL_ROLES.includes(staffUser.roleCode ?? '');
  const saleCancellable =
    sale &&
    (sale.status === PosSaleStatus.COMPLETED ||
      sale.status === PosSaleStatus.PENDING);
  const canCancel = saleCancellable && roleAllowsCancel;
  // Reimprimir: solo ventas COMPLETADAS (pendientes no tienen cobro y
  // canceladas no deben regenerar ticket).
  const canReprint = sale && sale.status === PosSaleStatus.COMPLETED;
  // Facturar después del cobro: mismas reglas que el API (ver
  // lib/invoiceEligibility). Sin handler no se ofrece.
  const canInvoice =
    !!sale &&
    !!onInvoiceSale &&
    canInvoiceSale({ sale, branchCountryCode, branchTz, invoicingEnabled });

  /**
   * Payload del ticket de ESTA venta (mismo para reimprimir y para el PDF):
   * contenido de kits/paquetes/promos igual que el ticket original. Si el
   * detalle trae productType se consulta solo esas líneas; con APIs
   * anteriores (sin productType) se consulta cada producto de la venta y se
   * imprime lo que tenga contenido. Tolerante: nunca bloquea.
   */
  async function buildReceiptPayload(
    current: NonNullable<typeof sale>,
  ): Promise<Parameters<typeof window.toniclife.printer.printSale>[0]> {
    const cashReceived = current.payments.reduce(
      (s, p) => s + (Number(p.amountReceived) || 0),
      0,
    );
    const changeGiven = current.payments.reduce(
      (s, p) => s + (Number(p.changeGiven) || 0),
      0,
    );
    const detailHasType = current.items.some((it) => it.productType != null);
    const componentsByProduct = await resolveComponentsForLines(
      current.items,
      {
        // Modo staff (JWT de usuario): el API exige la sucursal; la de la
        // venta es la correcta aunque el operador haya cambiado de sucursal.
        branchId: staffUser ? current.branchId : undefined,
        branchCountryCode,
      },
      { onlyKitLike: detailHasType },
    ).catch(() => new Map<string, KitComponent[]>());
    return {
      branchName,
      ticketName,
      ticketHeader,
      ticketFooter,
      saleNumber: current.saleNumber,
      createdAt: current.createdAt,
      customerName: current.customerName ?? undefined,
      customerNumber: current.customerNumber ?? undefined,
      currencySymbol,
      items: current.items.map((it) => {
        const comps = componentsByProduct.get(it.productId);
        // Regalo de campaña de membresía: a $0 y con "Regalo" en el ticket.
        const gift = it.membershipGift === true || it.promoRole === 'gift';
        return {
          name: it.productName,
          sku: it.productSku,
          quantity: it.quantity,
          unitPrice: gift ? 0 : Number(it.unitPrice),
          // Con cupón, el bruto del renglón (como el ticket original).
          total: saleLineTotal(current, it),
          // Si el precio incluye el impuesto, deducido del renglón guardado
          // (bloque de totales con cupón, lib/receiptTotals).
          taxIncluded: savedSaleItemTaxIncluded(it),
          gift,
          // Cantidad impresa = por unidad × cantidad de la línea.
          components: comps?.map((c) => ({
            name: c.name,
            quantity: c.quantity * it.quantity,
          })),
        };
      }),
      subtotal: Number(current.subtotal),
      discountAmount: Number(current.discountAmount) || 0,
      taxAmount: Number(current.taxAmount),
      total: Number(current.total),
      couponCode: current.couponCode ?? undefined,
      payments: current.payments.map((p) => ({
        label: PAYMENT_LABELS[p.paymentMethod] ?? p.paymentMethod,
        amount: Number(p.amount),
      })),
      amountReceived: cashReceived > 0 ? cashReceived : undefined,
      changeGiven,
      currencyCode: current.currencyCode ?? undefined,
      // Reimpresión: puntos de la venta desde los items (por unidad ×
      // cantidad); "totales" = snapshot del saldo al momento de la venta.
      salePoints: current.items.reduce(
        (s, it) => s + (it.points ?? 0) * it.quantity,
        0,
      ),
      periodPoints: current.accumulatedPoints,
      // Bloque MEMBRESÍA (campaña aplicada a la venta), igual que el original.
      membership: current.membership
        ? toReceiptMembership(current.membership)
        : undefined,
      // Bloque PROMOCIÓN (promo canjeada en la venta), igual que el original.
      promotions: toReceiptPromotions(current.promotions),
      // Bloque PROMOCIONES DE TEMPORADA (mig 186), igual que el original.
      seasonalPromotions: toReceiptSeasonal(current.seasonalPromotions),
    };
  }

  async function handleReprint() {
    if (!sale) return;
    setReprinting(true);
    try {
      // openDrawer=false: una reimpresion NUNCA abre el cajon de dinero.
      const r = await window.toniclife.printer.printSale(
        await buildReceiptPayload(sale),
        false,
      );
      if (r.ok) {
        toast.success(`Ticket ${sale.saleNumber} reimpreso`);
      } else {
        toast.error('No se pudo imprimir el ticket', { description: r.error });
      }
    } catch (err) {
      toast.error(
        `Error al imprimir: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setReprinting(false);
    }
  }

  /**
   * Ticket digital: el mismo ticket en PDF sin importar el modo de impresora,
   * para mandarlo por WhatsApp o guardarlo (CEDEAS, 21-oct-2026). Queda en
   * Documentos\Tonic Life\Tickets y se abre con el visor del SO.
   */
  async function handleSavePdf() {
    if (!sale) return;
    setSavingPdf(true);
    try {
      const r = await window.toniclife.printer.saveSalePdf(
        await buildReceiptPayload(sale),
      );
      if (r.ok) {
        toast.success(`Ticket ${sale.saleNumber} en PDF`, {
          description: `Guardado en ${r.path}; desde el visor lo compartes o guardas.`,
          duration: 8000,
        });
      } else {
        toast.error('No se pudo generar el PDF', { description: r.error });
      }
    } catch (err) {
      toast.error(
        `Error al generar el PDF: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setSavingPdf(false);
    }
  }

  /** Enlace de WhatsApp con el boleto digital (página pública con el QR). */
  function ticketWhatsappUrl(t: SaleEventTicket): string | null {
    if (!t.publicUrl) return null;
    const who = (t.attendeeName ?? sale?.customerName ?? '').trim();
    const text =
      `Hola${who ? ` ${who}` : ''}, aquí está tu boleto ${t.ticketNumber}` +
      `${t.eventName ? ` para ${t.eventName}` : ''} (Tonic Life): ${t.publicUrl}`;
    const digits = (t.attendeePhone ?? '').replace(/\D/g, '');
    // 10 dígitos = celular de México sin lada de país.
    const phone = digits.length === 10 ? `52${digits}` : digits;
    return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  }

  async function handleShareTicket(t: SaleEventTicket) {
    const url = ticketWhatsappUrl(t);
    if (!url) {
      toast.error('Este boleto no tiene enlace público');
      return;
    }
    const r = await window.toniclife.shell.openExternal(url);
    if (!r.ok) toast.error('No se pudo abrir WhatsApp', { description: r.error });
  }

  async function handleCopyTicketLink(t: SaleEventTicket) {
    if (!t.publicUrl) {
      toast.error('Este boleto no tiene enlace público');
      return;
    }
    try {
      await navigator.clipboard.writeText(t.publicUrl);
      toast.success(`Enlace del boleto ${t.ticketNumber} copiado`);
    } catch {
      toast.error('No se pudo copiar el enlace');
    }
  }

  async function handleOpenPdf() {
    if (!sale) return;
    setOpeningPdf(true);
    try {
      const { bytes, filename } = await posApi.getInvoicePdf(
        sale.id,
        sale.saleNumber,
      );
      const r = await window.toniclife.invoice.openPdf(
        filename,
        new Uint8Array(bytes),
      );
      if (!r.ok) {
        toast.error('No se pudo abrir el PDF', { description: r.error });
      }
    } catch (err) {
      toast.error(
        getApiErrorMessage(err, 'No se pudo descargar el PDF de la factura'),
      );
    } finally {
      setOpeningPdf(false);
    }
  }

  /** Abre el formulario de reenvío con el último destinatario o, si nunca se
   *  envió, con el correo fiscal guardado del cliente (404 = sin datos). Una
   *  factura «a otro nombre» no propone el correo del cliente: es de otro. */
  async function handleShowResend() {
    if (!sale) return;
    setShowResend(true);
    const last = firstRecipient(sale.invoice?.emailedTo);
    if (last) {
      setResendEmail(last);
      return;
    }
    const other = sale.invoice?.capturedReceiver;
    if (other) {
      if (other.email) setResendEmail(other.email);
      return;
    }
    if (!sale.customerId) return;
    try {
      const rows = await posApi.getCustomerFiscalData(sale.customerId);
      const fd = rows.find((r) => r.isDefault) ?? rows[0];
      if (fd?.email) setResendEmail((cur) => cur || fd.email || '');
    } catch {
      // Sin red o error del API: el cajero captura el correo a mano.
    }
  }

  async function handleSendEmail() {
    if (!sale) return;
    const email = resendEmail.trim();
    if (!looksLikeEmail(email)) {
      toast.error('Captura un correo válido');
      return;
    }
    setSendingEmail(true);
    try {
      const r = await posApi.sendInvoiceEmail(sale.id, [email]);
      toast.success(`Factura enviada a ${r.sentTo.join(', ')}`);
      setShowResend(false);
      // El detalle debe reflejar el nuevo envío (fecha y conteo).
      void qc.invalidateQueries({ queryKey: posKeys.all });
    } catch (err) {
      toast.error(
        getApiErrorMessage(err, 'No se pudo enviar la factura por correo'),
      );
    } finally {
      setSendingEmail(false);
    }
  }

  async function handleSendTickets() {
    if (!sale) return;
    const email = ticketsEmail.trim();
    if (!looksLikeEmail(email)) {
      toast.error('Captura un correo válido para los boletos');
      return;
    }
    setSendingTickets(true);
    try {
      const r = await posApi.sendSaleTicketsEmail(sale.id, email);
      toast.success(`${r.tickets} boleto(s) enviado(s) a ${r.sentTo}`);
      setTickets((prev) =>
        prev.map((t) =>
          t.status === 'cancelled'
            ? t
            : { ...t, emailedTo: r.sentTo, emailStatus: 'sent' },
        ),
      );
    } catch (err) {
      toast.error(
        getApiErrorMessage(err, 'No se pudieron enviar los boletos'),
      );
    } finally {
      setSendingTickets(false);
    }
  }

  async function handleCancel() {
    if (!sale || !reason.trim()) {
      toast.error('Indica el motivo de la cancelacion');
      return;
    }
    try {
      await cancelSale.mutateAsync({
        saleId: sale.id,
        input: { cancellationReason: reason.trim() },
      });
      toast.success(`Venta ${sale.saleNumber} cancelada`);
      onClose();
    } catch (err) {
      const e = err as { response?: { data?: { message?: string } } };
      toast.error(
        e.response?.data?.message || 'Error al cancelar la venta',
      );
    }
  }

  // Panel lateral (80 % del ancho): el detalle traía tablas más anchas que el
  // Dialog de 512 px y se cortaba. z-[60] porque puede abrirse encima de las
  // hojas de Entregas/Compras (z-50).
  return (
    <Sheet
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="z-[60] flex w-[80vw] flex-col gap-0 p-0 sm:max-w-[80vw]"
        showCloseButton={false}
        onInteractOutside={(e) => {
          if (busy) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        {/* Header */}
        <SheetHeader className="flex-row items-center justify-between space-y-0 border-b px-6 py-4 text-left">
          <div className="flex items-center gap-2">
            <Receipt className="size-5 text-primary" />
            <div>
              <SheetTitle className="text-lg font-bold text-foreground">
                {sale ? `Venta ${sale.saleNumber}` : 'Detalle de venta'}
              </SheetTitle>
              {sale && (
                <SheetDescription className="flex items-center gap-1.5 text-xs">
                  <span>
                    {formatDateTime(sale.createdAt, branchTz)} · {sale.sellerName}
                  </span>
                  {/* Canal de captura: la terminal de la sucursal vs una cuenta
                      personal (modo staff / call center). Migradas: folio M-. */}
                  {sale.saleNumber.startsWith('M-') ? (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                      Migrada del legacy
                    </span>
                  ) : sale.capturedVia === 'usuario' ? (
                    <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">
                      Call center / corporativo
                    </span>
                  ) : sale.capturedVia === 'terminal' ? (
                    <span
                      className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700"
                      title={sale.posLicenseKey ?? undefined}
                    >
                      {/* Etiqueta de la terminal que cobró (varias cajas). */}
                      {sale.posLicenseLabel
                        ? `Terminal: ${sale.posLicenseLabel}`
                        : 'Terminal de sucursal'}
                    </span>
                  ) : null}
                </SheetDescription>
              )}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            onClick={() => !busy && onClose()}
            disabled={busy}
            aria-label="Cerrar"
          >
            <X className="size-4 text-muted-foreground" />
          </Button>
        </SheetHeader>

        {/* Body (scroll propio; el pie queda fijo abajo) */}
        <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-6 py-5 space-y-4">
          {isLoading || !sale ? (
            <div className="text-sm text-muted-foreground py-6 text-center">
              Cargando venta...
            </div>
          ) : (
            <>
              {/* Estado + cliente */}
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">
                  {sale.customerName ?? 'Venta a publico'}
                  {sale.customerNumber ? (
                    <span className="ml-1 font-mono text-xs">
                      #{sale.customerNumber}
                    </span>
                  ) : null}
                </span>
                {sale.status === PosSaleStatus.CANCELLED ? (
                  <Badge variant="destructive">{sale.status}</Badge>
                ) : sale.status === PosSaleStatus.COMPLETED ? (
                  <Badge className="bg-emerald-100 text-emerald-700">
                    {sale.status}
                  </Badge>
                ) : sale.status === PosSaleStatus.PENDING ? (
                  <Badge className="bg-amber-100 text-amber-700">
                    {sale.status}
                  </Badge>
                ) : (
                  <Badge className="bg-purple-100 text-purple-700">
                    {sale.status}
                  </Badge>
                )}
              </div>

              {/* Entrega a domicilio ligada, o (modo staff) agregarla a una
                  venta ya cobrada que se capturó sin ella. */}
              {sale.delivery ? (
                <div
                  className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${
                    sale.delivery.status === 'cancelled'
                      ? 'border-muted bg-muted/40 text-muted-foreground'
                      : 'border-violet-200 bg-violet-50 text-violet-900'
                  }`}
                >
                  <Truck className="mt-0.5 size-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {/* Envío de Call Center (API mig 211): en qué envío va y
                          si todavía le están sumando ventas. */}
                      {sale.delivery.shipmentFolio ? (
                        <>
                          Envío{' '}
                          <span className="font-mono">{sale.delivery.shipmentFolio}</span> ·{' '}
                          {sale.delivery.shipmentStatus === 'open' &&
                          sale.delivery.status === 'pending'
                            ? 'En captura'
                            : sale.delivery.statusLabel}
                        </>
                      ) : (
                        <>Entrega a domicilio · {sale.delivery.statusLabel}</>
                      )}
                    </p>
                    <p>
                      Recibe {sale.delivery.recipientName}
                      {sale.delivery.recipientPhone
                        ? ` · ${sale.delivery.recipientPhone}`
                        : ''}
                    </p>
                    <p className="text-muted-foreground">{sale.delivery.addressText}</p>
                    {(sale.delivery.carrier || sale.delivery.trackingNumber) && (
                      <p className="font-medium">
                        {sale.delivery.carrier ?? 'Paquetería'}
                        {sale.delivery.trackingNumber
                          ? ` · guía ${sale.delivery.trackingNumber}`
                          : ''}
                      </p>
                    )}
                  </div>
                </div>
              ) : staffMode &&
                onAddDelivery &&
                sale.status === PosSaleStatus.COMPLETED ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onAddDelivery(sale)}
                  disabled={busy}
                  className="w-full gap-1.5 border-violet-300 text-violet-800 hover:bg-violet-50"
                  title="Confirmar destinatario y domicilio; Almacén la surte"
                >
                  <Truck className="size-4" />
                  {attachLabel ?? 'Agregar entrega a domicilio a esta venta'}
                </Button>
              ) : null}

              {/* Campaña de membresía (mig 168): posición otorgada al cobrar,
                  regalos (y cuáles NO se entregaron por falta de existencia)
                  y cupón de primera recompra. Misma información que el
                  bloque MEMBRESÍA del ticket. */}
              {sale.membership && (
                <MembershipCard membership={sale.membership} />
              )}

              {/* Items */}
              <div className="rounded-lg border overflow-hidden">
                <Table className="text-sm">
                  <TableHeader className="bg-muted/60">
                    <TableRow>
                      <TableHead className="text-left px-3 py-1.5 font-medium text-muted-foreground">
                        Producto
                      </TableHead>
                      <TableHead className="text-center px-2 py-1.5 font-medium text-muted-foreground">
                        Cant
                      </TableHead>
                      <TableHead className="text-right px-3 py-1.5 font-medium text-muted-foreground">
                        Total
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="divide-y">
                    {sale.items.map((it) => (
                      <TableRow key={it.id}>
                        <TableCell className="px-3 py-1.5">
                          <div className="text-foreground">
                            {it.productName}
                            {(it.membershipGift || it.promoRole === 'gift') && (
                              <Badge className="ml-1.5 bg-emerald-100 text-emerald-700">
                                Regalo
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground font-mono">
                            {it.productSku}
                          </div>
                        </TableCell>
                        <TableCell className="px-2 py-1.5 text-center tabular-nums">
                          {it.quantity}
                        </TableCell>
                        <TableCell className="px-3 py-1.5 text-right tabular-nums">
                          {fmt(saleLineTotal(sale, it))}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Totales con la misma presentación que el ticket impreso
                  (decisión de Sistemas, 29-oct-2026; lib/receiptTotals.ts):
                  sin cupón, Subtotal / Impuestos / Total como siempre; con
                  cupón y precio con IVA, Subtotal bruto / Cupón −D / Total e
                  "IVA incluido"; con impuesto añadido (US), Subtotal sin
                  impuesto / Descuento / Impuestos / Total. Lo guardado por el
                  API no cambia (subtotal e impuestos ya prorrateados). */}
              <div className="space-y-1 text-sm">
                {saleTotalsRows(sale).map((row) =>
                  row.kind === 'total' ? (
                    <div
                      key={row.kind}
                      className="flex justify-between pt-1 border-t font-bold text-foreground"
                    >
                      <span>Total</span>
                      <span className="tabular-nums">{fmt(row.amount)}</span>
                    </div>
                  ) : (
                    <Row
                      key={row.kind}
                      label={saleRowLabel(row, sale)}
                      value={
                        row.kind === 'discount'
                          ? `- ${fmt(-row.amount)}`
                          : fmt(row.amount)
                      }
                    />
                  ),
                )}
              </div>

              {/* Pagos */}
              {sale.payments.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                    Pagos
                  </h3>
                  <div className="rounded-lg border overflow-hidden">
                    <Table className="text-sm">
                      <TableBody>
                        {sale.payments.map((p) => (
                          <TableRow key={p.id}>
                            <TableCell className="px-3 py-1.5 text-muted-foreground">
                              {PAYMENT_LABELS[p.paymentMethod] ??
                                p.paymentMethod}
                              {p.changeGiven
                                ? ` (cambio ${fmt(Number(p.changeGiven))})`
                                : ''}
                            </TableCell>
                            <TableCell className="px-3 py-1.5 text-right tabular-nums text-foreground">
                              {fmt(Number(p.amount))}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}

              {/* Factura nominativa: folio, UUID, estado del PAC y envío por
                  correo (el API la manda al timbrar; aquí se puede reenviar). */}
              {(sale.invoice || sale.invoiceUuid) && (
                <div className="rounded-lg border p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold text-muted-foreground uppercase tracking-wide">
                      Factura CFDI
                      {sale.invoice?.folioDisplay ? (
                        <span className="ml-2 font-mono normal-case tracking-normal text-foreground">
                          {sale.invoice.folioDisplay}
                        </span>
                      ) : null}
                    </h3>
                    {sale.invoice?.providerStatus && (
                      <Badge
                        variant="outline"
                        className={
                          sale.invoice.providerStatus === 'cancelled'
                            ? 'border-destructive/40 text-destructive'
                            : 'border-emerald-300 text-emerald-700'
                        }
                      >
                        {INVOICE_STATUS_LABELS[sale.invoice.providerStatus] ??
                          sale.invoice.providerStatus}
                      </Badge>
                    )}
                  </div>
                  <div className="text-muted-foreground">
                    UUID{' '}
                    <span className="font-mono text-foreground">
                      {sale.invoice?.satUuid ?? sale.invoiceUuid}
                    </span>
                  </div>
                  {sale.invoice?.capturedReceiver && (
                    <div className="text-muted-foreground">
                      Facturada a otro nombre:{' '}
                      <span className="text-foreground">
                        {sale.invoice.receiverName}
                      </span>
                    </div>
                  )}
                  {/* Estado del correo sólo cuando el API adjunta `invoice`
                      (API anterior: sólo trae invoiceUuid y no se sabe si se
                      envió; no afirmar "sin enviar" ni ofrecer reenvío). */}
                  {sale.invoice ? (
                    sale.invoice.emailedAt ? (
                      <div className="flex items-start gap-1.5 text-muted-foreground">
                        <Mail className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
                        <span>
                          Correo enviado a{' '}
                          <span className="text-foreground">
                            {sale.invoice.emailedTo ?? '—'}
                          </span>{' '}
                          · {formatDateTime(sale.invoice.emailedAt, branchTz)} ·{' '}
                          {sale.invoice.emailCount ?? 1}{' '}
                          {(sale.invoice.emailCount ?? 1) === 1
                            ? 'envío'
                            : 'envíos'}
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-amber-700">
                        <Mail className="size-3.5 shrink-0" />
                        Sin enviar por correo
                      </div>
                    )
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleOpenPdf}
                      disabled={busy}
                      title="Abrir el PDF para verlo o imprimirlo"
                    >
                      <FileText />
                      {openingPdf ? 'Abriendo…' : 'Ver PDF'}
                    </Button>
                    {sale.invoice && !showResend && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleShowResend}
                        disabled={busy}
                      >
                        <Mail />
                        Reenviar por correo
                      </Button>
                    )}
                  </div>
                  {showResend && (
                    <div className="space-y-1.5 rounded-md bg-muted/40 p-2">
                      <Label className="text-xs">Enviar la factura a</Label>
                      <div className="flex items-center gap-2">
                        <Input
                          type="email"
                          value={resendEmail}
                          onChange={(e) => setResendEmail(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSendEmail();
                          }}
                          placeholder="correo@ejemplo.com"
                          className="h-8 text-xs"
                          disabled={sendingEmail}
                          autoFocus
                        />
                        <Button
                          size="sm"
                          onClick={handleSendEmail}
                          disabled={sendingEmail || !resendEmail.trim()}
                        >
                          <Send />
                          {sendingEmail ? 'Enviando…' : 'Enviar'}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setShowResend(false)}
                          disabled={sendingEmail}
                        >
                          Cancelar
                        </Button>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Se envían el PDF y el XML. Puedes cambiar el correo si el
                        cliente no lo recibió.
                      </p>
                    </div>
                  )}
                </div>
              )}
              {/* Boletos de evento: estado de envío y reenvío a otro correo */}
              {tickets.length > 0 && (
                <div className="space-y-1.5 rounded-md border border-[#a7c1e2] bg-[#C8DDF2]/20 p-2">
                  <p className="flex items-center gap-1 text-xs font-medium text-[#2f5165]">
                    <Ticket className="size-3.5" />
                    Boletos de evento ({tickets.length})
                  </p>
                  <ul className="space-y-0.5 text-[11px] text-muted-foreground">
                    {tickets.map((t) => (
                      <li key={t.id} className="flex flex-wrap items-center gap-x-2">
                        <span className="font-mono text-foreground">
                          {t.ticketNumber}
                        </span>
                        {t.label ? <span>· {t.label}</span> : null}
                        {t.status === 'cancelled' ? (
                          <span className="text-destructive">· cancelado</span>
                        ) : t.emailStatus === 'sent' &&
                          (t.emailedTo || t.attendeeEmail) ? (
                          <span>· enviado a {t.emailedTo || t.attendeeEmail}</span>
                        ) : t.emailStatus === 'skipped' || !t.attendeeEmail ? (
                          <span className="text-amber-700">· sin correo</span>
                        ) : (
                          <span className="text-amber-700">· sin enviar</span>
                        )}
                        {/* Boleto digital: el enlace público (QR + datos) por WhatsApp o copiado. */}
                        {t.status !== 'cancelled' && t.publicUrl && (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleShareTicket(t)}
                              className="inline-flex items-center gap-0.5 rounded border border-emerald-600/40 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 hover:bg-emerald-50"
                              title={`Mandar el boleto ${t.ticketNumber} por WhatsApp${t.attendeePhone ? ` al ${t.attendeePhone}` : ' (elige el contacto)'}`}
                            >
                              <MessageCircle className="size-3" />
                              WhatsApp
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyTicketLink(t)}
                              className="inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-medium text-foreground hover:bg-muted"
                              title="Copiar el enlace del boleto"
                            >
                              <Copy className="size-3" />
                              Copiar
                            </button>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                  <Label className="text-xs">Enviar los boletos a</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="email"
                      value={ticketsEmail}
                      onChange={(e) => setTicketsEmail(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSendTickets();
                      }}
                      placeholder="correo@ejemplo.com"
                      className="h-8 text-xs bg-card"
                      disabled={sendingTickets}
                    />
                    <Button
                      size="sm"
                      onClick={handleSendTickets}
                      disabled={sendingTickets || !ticketsEmail.trim()}
                    >
                      <Send />
                      {sendingTickets ? 'Enviando…' : 'Enviar'}
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Si el correo rebotó o el cliente quiere recibirlos en otro,
                    cámbialo aquí y vuelve a enviar.
                  </p>
                </div>
              )}
              {sale.globalInvoiceId && (
                <div className="text-xs text-muted-foreground">
                  Incluida en la{' '}
                  <span className="font-medium text-foreground">
                    factura global
                  </span>{' '}
                  del día; ya no admite factura nominativa.
                </div>
              )}

              {/* Cancelacion */}
              {sale.status === PosSaleStatus.CANCELLED && (
                <Alert variant="destructive" className="text-xs">
                  <Ban />
                  <AlertDescription className="text-xs text-destructive">
                    Cancelada
                    {sale.cancelledByName
                      ? ` por ${sale.cancelledByName}`
                      : ''}
                    {sale.cancellationReason
                      ? ` — ${sale.cancellationReason}`
                      : ''}
                  </AlertDescription>
                </Alert>
              )}

              {saleCancellable && !roleAllowsCancel && (
                <Alert className="text-xs">
                  <Ban />
                  <AlertDescription className="text-xs">
                    La cancelación de ventas está a cargo de Operaciones y de
                    CEDEAS. Si necesitas cancelar esta venta, solicítalo
                    indicando el folio{' '}
                    <span className="font-mono font-semibold">
                      {sale.saleNumber}
                    </span>{' '}
                    y el motivo.
                  </AlertDescription>
                </Alert>
              )}

              {showCancel && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 space-y-2">
                  <Label className="block text-sm font-medium text-destructive">
                    Motivo de la cancelacion
                  </Label>
                  <Textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={2}
                    placeholder="Describe por que se cancela la venta..."
                    className="w-full px-3 py-2 border rounded-md text-sm resize-none bg-background"
                    autoFocus
                  />
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={handleCancel}
                    disabled={cancelSale.isPending}
                  >
                    {cancelSale.isPending
                      ? 'Cancelando...'
                      : 'Confirmar cancelacion'}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-row items-center justify-between border-t bg-muted/30 px-6 py-4">
          {canCancel && !showCancel ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowCancel(true)}
              disabled={busy}
              className="text-destructive border-destructive/40 hover:bg-destructive/5"
            >
              <Ban />
              Cancelar venta
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            {canInvoice && sale && (
              <Button
                variant="outline"
                onClick={() => onInvoiceSale?.(sale.id)}
                disabled={busy}
                title="Facturar esta venta"
              >
                <FileText />
                Facturar
              </Button>
            )}
            {canReprint && (
              <Button
                variant="outline"
                onClick={handleSavePdf}
                disabled={busy}
                title="Ticket digital: el mismo ticket en PDF para mandarlo por WhatsApp o guardarlo"
              >
                <FileDown />
                {savingPdf ? 'Generando…' : 'Ticket PDF'}
              </Button>
            )}
            {canReprint && (
              <Button
                variant="outline"
                onClick={handleReprint}
                disabled={busy}
                data-tour="pos-reprint"
              >
                <Printer />
                {reprinting ? 'Imprimiendo…' : 'Reimprimir ticket'}
              </Button>
            )}
            <Button variant="outline" onClick={onClose} disabled={busy}>
              Cerrar
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-muted-foreground">
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

const fmtPts = (n: number) =>
  (Number(n) || 0).toLocaleString('es-MX', { maximumFractionDigits: 0 });

/** Tarjeta "Membresía" del detalle: la campaña aplicada a la venta. */
function MembershipCard({
  membership: m,
}: {
  membership: NonNullable<Sale['membership']>;
}) {
  const kitLabel = (k: string | null) =>
    k ? membershipPositionLabel(k) : 'sin kit';
  const tone =
    m.status === 'applied'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
      : m.status === 'reverted'
        ? 'border-muted bg-muted/40 text-muted-foreground'
        : 'border-amber-200 bg-amber-50 text-amber-900';
  return (
    <div className={`space-y-1 rounded-lg border p-2.5 text-xs ${tone}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-1.5 font-semibold">
          <Crown className="size-4 shrink-0" />
          <span className="truncate">Membresía · {m.name}</span>
          <span className="shrink-0 font-mono font-normal opacity-70">
            {m.code}
          </span>
        </p>
        <Badge
          variant="outline"
          className={
            m.status === 'applied'
              ? 'border-emerald-300 text-emerald-700'
              : m.status === 'reverted'
                ? 'border-muted-foreground/40 text-muted-foreground'
                : 'border-amber-300 text-amber-700'
          }
        >
          {membershipStatusLabel(m.status)}
        </Badge>
      </div>
      <p>
        Posición:{' '}
        <span className="font-medium">
          {membershipPositionLabel(m.grantPosition)}
        </span>
        {(m.kitTypeBefore || m.kitTypeAfter) && (
          <span className="opacity-80">
            {' '}
            ({kitLabel(m.kitTypeBefore)} → {kitLabel(m.kitTypeAfter)})
          </span>
        )}
        {' · '}
        {fmtPts(m.pointsCounted)} de {fmtPts(m.minPoints)} pts en producto
      </p>
      {m.gifts.length > 0 && (
        <p>
          <span className="font-medium">Incluye:</span>{' '}
          {m.gifts
            .map(
              (g) =>
                `${g.quantity} x ${g.name}${
                  g.delivered ? '' : ' (sin existencia, no entregado)'
                }`,
            )
            .join(', ')}
        </p>
      )}
      {m.couponCode && (
        <p>
          Cupón{' '}
          <span className="font-mono font-semibold">{m.couponCode}</span>
          {m.couponPercent != null
            ? `: ${formatCouponPercent(m.couponPercent)} en su primera recompra`
            : ''}
          {m.couponValidUntil
            ? `, válido hasta ${formatIsoDateDmy(m.couponValidUntil)}`
            : ''}
        </p>
      )}
      {m.error && <p className="text-destructive">{m.error}</p>}
    </div>
  );
}
