// corteOnline.ts - Pedidos en línea de la sucursal dentro de su corte (17-nov-2026).
//
// Contabilidad revisa en el corte de la sucursal también lo que se vendió y se pagó en la tienda
// en línea y se surtió o se recogió ahí, y quiere ver si se cobró con tarjeta o con ficha de OXXO
// (las dos por Stripe). Ese dinero NO entra a la caja: aquí va siempre aparte y nunca se suma a
// "Monto total" ni a las formas de pago de la caja. Lo que es cada pedido lo decide el servidor
// (bloque `onlineOrders` del resumen del corte); esto solo lo acomoda para la pantalla y el ticket.

import type { DailySalesSummary, OnlineOrderView, OnlineOrdersBlock } from '@/types/pos';

/** El bloque solo si el corte lo trae y hay algo que enseñar. */
export function onlineOrdersOf(
  summary: Pick<DailySalesSummary, 'onlineOrders'> | null | undefined,
): OnlineOrdersBlock | null {
  const block = summary?.onlineOrders;
  return block && block.included && block.count > 0 ? block : null;
}

/** Por qué este corte no trae pedidos en línea (null = sí los trae, o el servidor aún no los manda). */
export function onlineNotice(
  summary: Pick<DailySalesSummary, 'onlineOrders'> | null | undefined,
): string | null {
  const block = summary?.onlineOrders;
  if (!block || block.included) return null;
  if (block.reason === 'register_filter') {
    return 'El corte de una sola caja no incluye los pedidos en línea de la sucursal (no son de ninguna caja). Elige "Todas las cajas" para verlos.';
  }
  return 'No se pudieron leer los pedidos en línea de la sucursal. El corte de la caja sí está completo; vuelve a abrirlo en un momento.';
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface CorteTotals {
  /** Lo cobrado en la caja (ventas del punto de venta). */
  register: number;
  /** Pedidos en línea de la sucursal (cobrados en la tienda, no en la caja). */
  online: number;
  onlineCount: number;
  /** Caja + en línea: lo que Contabilidad le revisa a la sucursal. */
  branch: number;
}

export function corteTotals(
  summary: Pick<DailySalesSummary, 'totalAmount' | 'onlineOrders'>,
): CorteTotals {
  const block = onlineOrdersOf(summary);
  const register = round2(Number(summary.totalAmount) || 0);
  const online = round2(block?.total ?? 0);
  return {
    register,
    online,
    onlineCount: block?.count ?? 0,
    branch: round2(register + online),
  };
}

/** "OXXO (Stripe) · ref. 9300012345678901" o solo la forma de cobro. */
export function onlinePaymentText(
  order: Pick<OnlineOrderView, 'paymentLabel' | 'paymentReference'>,
): string {
  return order.paymentReference
    ? `${order.paymentLabel} · ref. ${order.paymentReference}`
    : order.paymentLabel;
}

/** Estado de la entrega con su fecha cuando ya se entregó. */
export function onlineDeliveryText(
  order: Pick<OnlineOrderView, 'deliveryLabel' | 'deliveryMode' | 'receivedByName'>,
): string {
  const where = order.deliveryMode === 'pickup' ? 'Recoger en sucursal' : 'Envío a domicilio';
  const who = order.receivedByName ? ` · recibió ${order.receivedByName}` : '';
  return `${order.deliveryLabel} · ${where}${who}`;
}

/** Sin acentos ni eñes: el ticket térmico se imprime en ASCII. */
export function printable(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^\x20-\x7e]/g, '');
}

const PRINT_LABEL: Record<string, string> = {
  stripe_card: 'Tarjeta (Stripe)',
  stripe_oxxo: 'OXXO (Stripe)',
  unknown: 'Sin forma de pago',
};
const PRINT_TAG: Record<string, string> = {
  stripe_card: 'TARJ',
  stripe_oxxo: 'OXXO',
  unknown: '',
};

export interface CorteOnlinePrint {
  count: number;
  total: number;
  /** Caja + en línea. */
  branchTotal: number;
  payments: { label: string; count: number; amount: number }[];
  orders: { orderNumber: string; tag: string; total: number }[];
}

/** Lo que se imprime de los pedidos en línea en el ticket del corte; null si no hay. */
export function corteOnlinePrint(
  summary: Pick<DailySalesSummary, 'totalAmount' | 'onlineOrders'>,
): CorteOnlinePrint | null {
  const block = onlineOrdersOf(summary);
  if (!block) return null;
  return {
    count: block.count,
    total: block.total,
    branchTotal: corteTotals(summary).branch,
    payments: block.byPayment.map((p) => ({
      label: PRINT_LABEL[p.key] ?? printable(p.label),
      count: p.count,
      amount: p.total,
    })),
    orders: block.orders.map((o) => ({
      orderNumber: o.orderNumber,
      tag: PRINT_TAG[o.paymentKey] ?? '',
      total: o.total,
    })),
  };
}
