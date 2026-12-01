// Cart - Panel del carrito del POS.
// Portado de toniclife-next PosCart: items + cliente + cupón + totales.
// El descuento MANUAL fue retirado (decisión ago-2026): todo descuento entra
// por CUPÓN creado en admin, validado server-side y trazado en el canje.

import { useEffect, useState } from 'react';
import {
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  X,
  Tag,
  Package,
  Loader2,
  Ticket,
  Truck,
  History,
  Pencil,
  Store,
  Sparkles,
  Gift,
  FileText,
  PackageCheck,
  PackagePlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePosCartStore } from '@/stores/pos-cart.store';
import { couponValidationInput } from '@/lib/couponValidation';
import { buildReceiptTotalsRows } from '@/lib/receiptTotals';
import { posApi } from '@/lib/posApi';
import { formatIncludes, isKitLikeType } from '@/lib/kitComponents';
import { eventLine } from '@/lib/eventInfo';
import { seasonalLineLabel } from '@/lib/seasonalReceipt';
import {
  checkoutVerb,
  deliveryPanelActions,
  deliveryPanelTooltip,
  deliveryPlaceText,
  shipmentSalesCountText,
} from '@/lib/shipments';
import type { DeliveryDraft } from '@/types/deliveries';
import { useMembershipBag } from '@/hooks/useMembership';
import { CustomerSelector } from './CustomerSelector';
import { PosPointsBar } from './PosPointsBar';
import { MembershipBagCard } from './MembershipBagCard';
import { QuoteDialog } from './QuoteDialog';

interface CartProps {
  currencySymbol: string;
  currencyCode: string;
  isProcessing?: boolean;
  onCheckout?: () => void;
  /** Sucursal efectiva (umbrales de promos vigentes en la barra de puntos). */
  branchId?: string;
  /** MODO STAFF (Call Center): habilita el selector Mostrador / Entrega a
   *  domicilio y el botón Compras. En terminal normal no se muestra nada. */
  staffMode?: boolean;
  /** Tipo de venta elegido: true = entrega a domicilio. */
  deliveryMode?: boolean;
  onDeliveryModeChange?: (deliveryMode: boolean) => void;
  /** Entrega a domicilio confirmada para esta venta (null = sin confirmar).
   *  Con `shipmentFolio` es un ENVÍO con folio: un destino para una o varias
   *  ventas (una por distribuidor); con `shipmentJoined` la caja se sumó a uno
   *  que abrió otra agente. */
  delivery?: DeliveryDraft | null;
  /** Abre el diálogo de entrega a domicilio (confirmar datos y domicilio). */
  onDelivery?: () => void;
  /** Quita la entrega del carrito (el envío propio sin ventas se descarta; el
   *  ajeno solo se suelta). */
  onDeliveryClear?: () => void;
  /** Termina el envío: Almacén ya lo puede surtir. */
  onDeliveryFinish?: () => void;
  /** Terminando o descartando el envío en el servidor. */
  deliveryBusy?: boolean;
  /** Abre el buscador "Agregar a un envío abierto". */
  onPickShipment?: () => void;
  /** Compras anteriores del distribuidor asignado. */
  onShowPurchases?: () => void;
  /** Sucursal para las campañas de membresía SOLO en modo staff (JWT de
   *  usuario); la terminal se identifica por su licencia. */
  membershipBranchId?: string;
  /** Datos de la sucursal para la COTIZACIÓN (botón del encabezado): nombre,
   *  zona horaria y quién atiende en modo staff. */
  quoteBranchName?: string;
  quoteTimezone?: string;
  quoteAttendedBy?: string;
}

// Último aviso de "pieza gratis automática" ya mostrado: el carrito no se
// desmonta entre ventas, pero si se vuelve a montar no repite un aviso viejo.
let lastAutoGiftShown = 0;

// Tope de cantidad del item (espejo del store): maxQuantity explícito o 1
// por default para promocionales — el canje está limitado por derechos.
const itemMaxQty = (item: {
  maxQuantity?: number;
  productType?: string;
}): number | undefined =>
  item.maxQuantity ?? (item.productType === 'promotional' ? 1 : undefined);

export function Cart({
  currencySymbol,
  currencyCode,
  isProcessing,
  onCheckout,
  branchId,
  staffMode,
  deliveryMode,
  onDeliveryModeChange,
  delivery,
  onDelivery,
  onDeliveryClear,
  onDeliveryFinish,
  deliveryBusy,
  onPickShipment,
  onShowPurchases,
  membershipBranchId,
  quoteBranchName,
  quoteTimezone,
  quoteAttendedBy,
}: CartProps) {
  const cart = usePosCartStore((s) => s.cart);
  const updateItemQuantity = usePosCartStore((s) => s.updateItemQuantity);
  const removeItem = usePosCartStore((s) => s.removeItem);
  const clearCart = usePosCartStore((s) => s.clearCart);
  const setCoupon = usePosCartStore((s) => s.setCoupon);
  const clearCoupon = usePosCartStore((s) => s.clearCoupon);
  const setAttendeeEmail = usePosCartStore((s) => s.setAttendeeEmail);

  // Pieza gratis automática (3x2, compra 5 y llévate 1): el cajero ve por qué
  // la cantidad cambió sola, o que no hubo existencia para la gratis.
  const autoGift = usePosCartStore((s) => s.autoGift);
  useEffect(() => {
    if (!autoGift || autoGift.seq <= lastAutoGiftShown) return;
    lastAutoGiftShown = autoGift.seq;
    if (autoGift.kind === 'added') {
      toast.success(autoGift.text, { duration: 6000 });
    } else if (autoGift.kind === 'missing') {
      toast.warning(autoGift.text, { duration: 8000 });
    } else {
      // removed / claimed: informativos.
      toast.info(autoGift.text);
    }
  }, [autoGift]);

  const [showCoupon, setShowCoupon] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [couponError, setCouponError] = useState<string | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  // Cotización: la hoja completa del carrito para copiar como imagen o PDF.
  const [quoteOpen, setQuoteOpen] = useState(false);

  // El panel del cupón se resetea cuando el carrito queda vacío (cobro
  // exitoso, Vaciar o quitar el último item): el Cart no se desmonta entre
  // ventas y el input/error quedaban abiertos para la venta siguiente.
  const cartEmpty = cart.items.length === 0;
  useEffect(() => {
    if (cartEmpty) {
      setShowCoupon(false);
      setCouponInput('');
      setCouponError(null);
    }
  }, [cartEmpty]);

  const itemCount = cart.items.reduce((sum, it) => sum + it.quantity, 0);
  const fmt = (n: number) => posApi.formatCurrency(n, currencySymbol);
  // Qué ofrece el recuadro de la entrega: terminar (envío propio con ventas) o
  // quitar (entrega suelta, envío propio vacío o envío al que la caja se sumó).
  const deliveryActions = delivery ? deliveryPanelActions(delivery) : null;
  const hasCoupon = !!cart.couponCode && (cart.couponDiscount ?? 0) > 0;
  // Filas del bloque de totales (lib/receiptTotals.ts): misma presentación
  // que el ticket impreso y el detalle de venta. El descuento manual solo
  // puede venir de estado viejo (ya no hay UI); se muestra igual que el
  // cupón pero con la etiqueta "Descuento".
  const totalsRows = buildReceiptTotalsRows({
    items: cart.items.map((it) => ({
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      lineDiscount: it.discountAmount,
      taxIncluded: it.isIncludedInPrice,
      // Solo los renglones con impuesto opinan sobre taxIncluded (un
      // producto MX sin regla fiscal llega como "no incluido").
      taxRate: it.taxRate,
    })),
    subtotal: cart.subtotal,
    discountAmount:
      (cart.couponCode ? cart.couponDiscount : cart.discountAmount) ?? 0,
    taxAmount: cart.taxAmount,
    total: cart.total,
    couponCode: cart.couponCode,
  });
  // "Bolsa" de membresía elegida desde el catálogo: mientras no se cumpla
  // (distribuidor, que le aplique, puntos) el cobro queda bloqueado.
  const bag = useMembershipBag(membershipBranchId);

  async function applyCoupon() {
    if (validatingCoupon) return; // Enter repetido: evita doble validación
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    setValidatingCoupon(true);
    setCouponError(null);
    try {
      // Base del descuento: el TOTAL CON IMPUESTO del carrito antes de
      // cualquier descuento (lo que paga el cliente; regla 29-oct-2026). No
      // sirve subtotal + impuestos: esos ya quedan con el descuento aplicado.
      // El API re-valida al crear la venta.
      // La sucursal va siempre: en modo staff no hay terminal y, sin ella, el
      // servidor no puede validar ningún cupón (ver lib/couponValidation).
      const result = await posApi.validateCoupon(
        couponValidationInput({
          code,
          items: cart.items,
          customerId: cart.customerId,
          branchId,
        }),
      );
      if (!result.valid || !result.coupon) {
        setCouponError(result.reason || 'Cupón inválido');
        return;
      }
      setCoupon(
        result.coupon.code,
        result.discount,
        result.coupon.description || undefined,
      );
      setShowCoupon(false);
      setCouponInput('');
      toast.success(
        `Cupón ${result.coupon.code}: - ${fmt(result.discount)}${result.coupon.employeeOnly ? ' (empleados)' : ''}`,
      );
    } catch (err) {
      const e = err as { response?: { data?: { message?: string } } };
      setCouponError(e.response?.data?.message || 'No se pudo validar el cupón');
    } finally {
      setValidatingCoupon(false);
    }
  }

  function removeCoupon() {
    clearCoupon();
    setCouponInput('');
    setCouponError(null);
  }

  return (
    <div className="flex flex-col h-full bg-card border-l">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b">
        <div className="flex items-center gap-2">
          <ShoppingCart className="size-5 text-primary" />
          <h2 className="font-semibold text-foreground">Carrito</h2>
          {itemCount > 0 && (
            <span className="bg-primary text-primary-foreground text-xs font-bold rounded-full px-2 py-0.5">
              {itemCount}
            </span>
          )}
        </div>
        {cart.items.length > 0 && (
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setQuoteOpen(true)}
              className="h-auto p-0 gap-1 text-xs text-muted-foreground hover:bg-transparent hover:text-primary"
              title="Ver el carrito completo como cotización: copiar como imagen para el correo o guardar en PDF"
            >
              <FileText className="size-3.5" />
              Cotización
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={clearCart}
              className="h-auto p-0 gap-1 text-xs text-muted-foreground hover:bg-transparent hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
              Vaciar
            </Button>
          </div>
        )}
      </div>

      {/* MODO STAFF: tipo de venta. "Entrega a domicilio" = Call Center
          confirma destinatario y domicilio y Almacén surte al cobrar. */}
      {staffMode && (
        <div className="px-4 py-2 border-b">
          <div className="grid grid-cols-2 gap-1 rounded-md bg-muted p-0.5 text-xs">
            <button
              type="button"
              onClick={() => onDeliveryModeChange?.(false)}
              className={`flex items-center justify-center gap-1 rounded px-2 py-1.5 font-medium transition-colors ${
                !deliveryMode ? 'bg-background shadow text-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Store className="size-3.5" />
              Mostrador
            </button>
            <button
              type="button"
              onClick={() => onDeliveryModeChange?.(true)}
              className={`flex items-center justify-center gap-1 rounded px-2 py-1.5 font-medium transition-colors ${
                deliveryMode ? 'bg-violet-600 text-white shadow' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Truck className="size-3.5" />
              Entrega a domicilio
            </button>
          </div>
          {deliveryMode && !delivery && (
            <>
              {!cart.customerId && (
                <p className="mt-1.5 text-[11px] leading-snug text-violet-800">
                  1) Asigna al distribuidor · 2) confirma a dónde va el pedido · 3) agrega
                  productos y cobra. Al cobrar te pregunto si va otra venta en el mismo envío
                  (cuando un distribuidor pide por varios).
                </p>
              )}
              {onPickShipment && (
                <button
                  type="button"
                  onClick={onPickShipment}
                  className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-[11px] font-medium text-violet-900 transition-colors hover:bg-violet-100"
                  title="El domicilio ya lo confirmó otra venta: suma esta al mismo envío"
                >
                  <PackagePlus className="size-3.5" />
                  Agregar a un envío abierto
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Selector de cliente / precio publico */}
      <CustomerSelector />

      {/* Progreso de puntos del distribuidor */}
      {cart.customerId && (
        <PosPointsBar
          customerId={cart.customerId}
          cartPoints={cart.totalPoints}
          branchId={branchId}
        />
      )}

      {/* MODO STAFF con distribuidor asignado: sus compras anteriores y, en
          entrega a domicilio, a dónde va el pedido (o el botón para
          confirmarlo). El recuadro ocupa DOS renglones para no quitarle lugar a
          la lista de productos en pantallas chicas; el detalle completo sale al
          pasar el cursor. Almacén surte y envía desde el admin. */}
      {staffMode && (cart.customerId || (deliveryMode && delivery)) && (
        <div className="px-4 py-1.5 border-b">
          {deliveryMode && delivery ? (
            <div
              className="rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-[11px] text-violet-900"
              title={deliveryPanelTooltip(delivery)}
            >
              <div className="flex items-center gap-1">
                <Truck className="size-3.5 shrink-0" />
                <p className="min-w-0 flex-1 truncate font-semibold">
                  {delivery.shipmentFolio ? (
                    <>
                      <span className="font-mono">{delivery.shipmentFolio}</span>
                      {delivery.shipmentStatus === 'closed' ? ' (terminado)' : ''}
                    </>
                  ) : (
                    'Entrega a domicilio'
                  )}{' '}
                  · recibe {delivery.recipientName}
                </p>
                {onShowPurchases && cart.customerId && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={onShowPurchases}
                    className="size-6 shrink-0"
                    title="Compras anteriores del distribuidor"
                  >
                    <History className="size-3.5" />
                  </Button>
                )}
                {onDelivery && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={onDelivery}
                    disabled={deliveryBusy || !cart.customerId}
                    className="size-6 shrink-0"
                    title={
                      cart.customerId
                        ? 'Cambiar destinatario o domicilio'
                        : 'Asigna al distribuidor para corregir el destino'
                    }
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                )}
                {onDeliveryClear && deliveryActions?.canRemove && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={onDeliveryClear}
                    disabled={deliveryBusy}
                    className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                    title={deliveryActions.removeTitle}
                  >
                    <X className="size-3.5" />
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <p className="min-w-0 flex-1 truncate">{deliveryPlaceText(delivery)}</p>
                {/* Cuántas ventas lleva: aparte del lugar, para que nunca se corte. */}
                {shipmentSalesCountText(delivery) && (
                  <span className="shrink-0 font-medium">
                    · {shipmentSalesCountText(delivery)}
                  </span>
                )}
                {delivery.noTicket && (
                  <span
                    className="shrink-0 rounded-full bg-red-100 px-1.5 font-semibold text-red-700"
                    title="Enviar sin ticket y sin nota dentro del paquete"
                  >
                    Sin ticket
                  </span>
                )}
                {onDeliveryFinish && deliveryActions?.canFinish && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={onDeliveryFinish}
                    disabled={deliveryBusy}
                    className="h-5 shrink-0 gap-1 bg-violet-600 px-1.5 text-[11px] hover:bg-violet-700"
                    title="Ya no va otra venta: Almacén recibe el envío completo"
                  >
                    <PackageCheck className="size-3" />
                    Terminar envío
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {onShowPurchases && cart.customerId && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onShowPurchases}
                  className="h-7 gap-1 text-xs"
                  title="Compras anteriores del distribuidor"
                >
                  <History className="size-3.5" />
                  Compras
                </Button>
              )}
              {deliveryMode && onDelivery && cart.customerId && (
                <Button
                  type="button"
                  size="sm"
                  onClick={onDelivery}
                  className="h-7 flex-1 gap-1 bg-violet-600 text-xs hover:bg-violet-700"
                  title="Confirmar quién recibe, teléfono y domicilio"
                >
                  <Truck className="size-3.5" />
                  Confirmar domicilio de entrega
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Boletos de evento: a qué correo se mandan (por defecto el del cliente) */}
      {cart.items.some((i) => i.event) && (
        <div className="px-4 py-2 border-b bg-[#C8DDF2]/20 space-y-1">
          <label className="flex items-center gap-1 text-[11px] font-medium text-[#2f5165]">
            <Ticket className="size-3" />
            Correo para los boletos
          </label>
          <Input
            type="email"
            value={cart.attendeeEmail ?? cart.customerEmail ?? ''}
            onChange={(e) => setAttendeeEmail(e.target.value)}
            placeholder="correo@ejemplo.com"
            className="h-8 text-xs bg-card"
            aria-label="Correo al que se envían los boletos del evento"
          />
          <p className="text-[10px] text-muted-foreground">
            {cart.customerEmail
              ? 'Por defecto el del cliente; cámbialo si quiere recibirlos en otro.'
              : 'Sin correo los boletos se emiten pero no se envían (se pueden mandar después desde la venta).'}
          </p>
        </div>
      )}

      {/* Items */}
      <div className="flex-1 overflow-y-auto">
        <MembershipBagCard bag={bag} />
        {cart.items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-muted-foreground gap-2 px-6 text-center">
            <ShoppingCart className="size-10 opacity-30" />
            <p className="text-sm">
              {bag.selectedId
                ? 'Agrega producto para llenar la bolsa de membresía.'
                : 'El carrito esta vacio. Busca productos para agregar.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y">
            {cart.items.map((item) => (
              <li key={item.productId} className="p-3 flex gap-3">
                {/* Imagen */}
                <div className="size-12 rounded-md bg-muted/40 overflow-hidden shrink-0">
                  {item.productImage ? (
                    <img
                      src={item.productImage}
                      alt={item.productName}
                      className="w-full h-full object-contain p-0.5"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-muted-foreground/40 text-xs font-bold">
                      {item.productName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                </div>

                {/* Detalle */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div
                        className="text-sm font-medium text-foreground line-clamp-2 break-words"
                        title={item.productName}
                      >
                        {item.productName}
                      </div>
                      <div className="text-[11px] text-muted-foreground font-mono">
                        {item.productSku}
                      </div>
                      {item.event && (
                        <p
                          className="mt-0.5 flex items-center gap-1 text-[11px] text-[#3E667D]"
                          title={`Boleto del evento ${item.event.name}: al cobrar se emiten ${item.quantity * item.event.ticketsPerUnit} boleto(s) y se envían al correo del cliente`}
                        >
                          <Ticket className="size-3 shrink-0" />
                          <span className="truncate">
                            {eventLine(item.event)} · {item.quantity * item.event.ticketsPerUnit} boleto(s)
                          </span>
                        </p>
                      )}
                      {item.promo && (
                        <p
                          className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-emerald-700"
                          title={`${item.promo.name}${item.promo.kitBonusExcluded ? ' · sin bono de inscripción' : ''}`}
                        >
                          <Sparkles className="size-3 shrink-0" />
                          <span className="truncate">
                            {seasonalLineLabel(item.promo, fmt)}
                            {item.promo.kitBonusExcluded ? ' · sin bono' : ''}
                          </span>
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeItem(item.productId)}
                      className="size-6 shrink-0 text-muted-foreground hover:bg-transparent hover:text-destructive"
                      title="Quitar"
                    >
                      <X className="size-4" />
                    </Button>
                  </div>

                  {/* "Incluye" — contenido del kit/paquete/promo en una
                      línea (lo mismo que imprimirá el ticket, por unidad).
                      El texto completo va en el title. */}
                  {isKitLikeType(item.productType) &&
                    item.components &&
                    item.components.length > 0 &&
                    (() => {
                      const inc = formatIncludes(item.components);
                      return (
                        <p
                          className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground"
                          title={inc.full}
                        >
                          <Package className="size-3 shrink-0" />
                          <span className="truncate">{inc.truncated}</span>
                        </p>
                      );
                    })()}

                  <div className="mt-1.5 flex items-center justify-between">
                    {/* Stepper de cantidad */}
                    <div className="flex items-center border rounded-md">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() =>
                          updateItemQuantity(item.productId, item.quantity - 1)
                        }
                        className="size-7 rounded-none hover:bg-muted"
                      >
                        <Minus className="size-3" />
                      </Button>
                      <span className="px-2 text-sm font-medium tabular-nums min-w-[2rem] text-center">
                        {item.quantity}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() =>
                          updateItemQuantity(item.productId, item.quantity + 1)
                        }
                        disabled={
                          (item.stock != null && item.quantity >= item.stock) ||
                          (itemMaxQty(item) != null &&
                            item.quantity >= (itemMaxQty(item) as number))
                        }
                        title={
                          itemMaxQty(item) != null &&
                          item.quantity >= (itemMaxQty(item) as number)
                            ? `Límite de canje: ${itemMaxQty(item)} por derechos disponibles`
                            : undefined
                        }
                        className="size-7 rounded-none hover:bg-muted disabled:opacity-40"
                      >
                        <Plus className="size-3" />
                      </Button>
                    </div>

                    <div className="text-right">
                      <div className="text-sm font-semibold text-foreground tabular-nums">
                        {fmt(item.total)}
                      </div>
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        {fmt(item.unitPrice)} c/u
                      </div>
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {(cart.seasonalGifts?.length ?? 0) > 0 && (
          <div className="border-t bg-emerald-50/60 p-3">
            <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
              <Gift className="size-3" /> Regalos de temporada (se agregan al cobrar)
            </p>
            <ul className="mt-1 space-y-0.5 text-xs text-emerald-900">
              {cart.seasonalGifts!.map((g) => (
                <li key={`${g.promotionId}-${g.productId}`} className="flex justify-between gap-2">
                  <span className="truncate">
                    {g.quantity} × {g.name}
                    <span className="ml-1 font-mono text-[10px] text-emerald-700">{g.promoCode}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{fmt(0)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Cupón de descuento (los descuentos manuales fueron retirados) */}
      {cart.items.length > 0 && (
        <div className="border-t px-4 py-2.5">
          {hasCoupon ? (
            <div className="flex items-center justify-between text-sm">
              <span className="flex min-w-0 items-center gap-1.5 text-emerald-700">
                <Tag className="size-3.5 shrink-0" />
                <span className="truncate">
                  Cupón <span className="font-mono font-semibold">{cart.couponCode}</span>
                  {cart.couponDescription ? ` — ${cart.couponDescription}` : ''}
                </span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={removeCoupon}
                className="size-6 shrink-0 text-muted-foreground hover:bg-transparent hover:text-destructive"
                title="Quitar cupón"
              >
                <X className="size-4" />
              </Button>
            </div>
          ) : showCoupon ? (
            <div className="space-y-2">
              <div className="flex gap-2">
                <Input
                  value={couponInput}
                  onChange={(e) => {
                    setCouponInput(e.target.value.toUpperCase());
                    setCouponError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void applyCoupon();
                    }
                  }}
                  placeholder="Código del cupón"
                  className="h-8 flex-1 font-mono uppercase"
                  autoFocus
                />
                <Button
                  size="sm"
                  onClick={() => void applyCoupon()}
                  disabled={validatingCoupon || !couponInput.trim()}
                >
                  {validatingCoupon ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    'Aplicar'
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setShowCoupon(false);
                    setCouponError(null);
                  }}
                >
                  Cancelar
                </Button>
              </div>
              {couponError && (
                <p className="text-xs text-destructive">{couponError}</p>
              )}
            </div>
          ) : (
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => setShowCoupon(true)}
              className="h-auto gap-1.5 p-0 text-xs"
            >
              <Tag className="size-3.5" />
              Aplicar cupón
            </Button>
          )}
        </div>
      )}

      {/* Totales + Cobrar. El store trae subtotal e impuestos YA con el
          descuento (cupón o manual) prorrateado (regla 29-oct-2026). Lo que se
          MUESTRA sigue la decisión de Sistemas (29-oct 11:40), igual que el
          ticket impreso y el detalle (lib/receiptTotals.ts): sin cupón,
          Subtotal / Impuestos / Total como siempre; con cupón y precio con
          IVA, Subtotal bruto / Cupón −D / Total y la línea "IVA incluido";
          con impuesto añadido (US), Subtotal sin impuesto / Descuento /
          Impuestos / Total. */}
      <div className="border-t p-4 space-y-2">
        {totalsRows.map((row) => {
          switch (row.kind) {
            case 'discount':
              return (
                <div
                  key={row.kind}
                  className="flex justify-between text-sm text-emerald-600"
                >
                  <span>
                    {row.code ? (
                      <>
                        Cupón <span className="font-mono">{row.code}</span>
                      </>
                    ) : (
                      row.label
                    )}
                  </span>
                  <span className="tabular-nums">- {fmt(-row.amount)}</span>
                </div>
              );
            case 'total':
              return (
                <div
                  key={row.kind}
                  className="flex justify-between items-baseline pt-2 border-t"
                >
                  <span className="font-semibold text-foreground">Total</span>
                  <span className="text-xl font-bold text-primary tabular-nums">
                    {fmt(row.amount)}
                  </span>
                </div>
              );
            case 'taxIncluded':
              return (
                <div
                  key={row.kind}
                  className="flex justify-between text-[11px] text-muted-foreground"
                >
                  <span>IVA incluido</span>
                  <span className="tabular-nums">{fmt(row.amount)}</span>
                </div>
              );
            default:
              return (
                <div
                  key={row.kind}
                  className="flex justify-between text-sm text-muted-foreground"
                >
                  <span>{row.kind === 'tax' ? 'Impuestos' : 'Subtotal'}</span>
                  <span className="tabular-nums">{fmt(row.amount)}</span>
                </div>
              );
          }
        })}
        {(cart.seasonalDiscount ?? 0) > 0 && (
          <div className="flex justify-between text-[11px] text-emerald-700">
            <span>Ahorro por promociones de temporada</span>
            <span className="tabular-nums">{fmt(cart.seasonalDiscount ?? 0)}</span>
          </div>
        )}
        {cart.totalPoints > 0 && (
          <div className="flex justify-between text-[11px] text-muted-foreground">
            <span>Puntos de la venta</span>
            <span className="tabular-nums">{cart.totalPoints.toFixed(2)} pts</span>
          </div>
        )}

        <Button
          size="xl"
          className="w-full mt-2"
          disabled={cart.items.length === 0 || isProcessing || bag.blocking}
          onClick={onCheckout}
        >
          {isProcessing
            ? 'Procesando...'
            : `${checkoutVerb(deliveryMode, delivery)} ${cart.items.length > 0 ? fmt(cart.total) : ''}`}
          {!isProcessing && (
            <span className="text-xs font-normal opacity-80 ml-1">
              {currencyCode}
            </span>
          )}
        </Button>
        {bag.blocking && cart.items.length > 0 && (
          <p className="text-[11px] leading-snug text-amber-800">
            Bolsa {bag.offer?.code ?? 'de membresía'}: {bag.message} Para cobrar sin la
            campaña, quita la bolsa.
          </p>
        )}
      </div>

      <QuoteDialog
        open={quoteOpen && cart.items.length > 0}
        onClose={() => setQuoteOpen(false)}
        context={{
          branchName: quoteBranchName ?? '',
          timezone: quoteTimezone,
          attendedBy: quoteAttendedBy,
          currencySymbol,
          currencyCode,
        }}
      />
    </div>
  );
}
