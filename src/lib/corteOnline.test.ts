import { describe, expect, it } from 'vitest';
import {
  corteOnlinePrint,
  corteTotals,
  onlineDeliveryText,
  onlineNotice,
  onlineOrdersOf,
  onlinePaymentText,
  printable,
} from './corteOnline';
import type { OnlineOrderView, OnlineOrdersBlock } from '@/types/pos';

const order = (over: Partial<OnlineOrderView> = {}): OnlineOrderView => ({
  id: 'o-1',
  orderNumber: 'TL2611150347',
  orderedAt: '2026-11-16T02:35:57.000Z',
  customerName: 'ELIZABETH COLON',
  customerNumber: '1757625',
  total: 1124,
  units: 6,
  paymentKey: 'stripe_card',
  paymentLabel: 'Tarjeta en línea (Stripe)',
  paymentReference: null,
  paidAt: '2026-11-16T02:37:37.000Z',
  deliveryMode: 'pickup',
  deliveryStatus: 'ready',
  deliveryLabel: 'Listo para recoger',
  deliveredAt: null,
  receivedByName: null,
  ...over,
});

const block = (over: Partial<OnlineOrdersBlock> = {}): OnlineOrdersBlock => ({
  included: true,
  reason: null,
  count: 2,
  total: 1686.5,
  units: 8,
  byPayment: [
    { key: 'stripe_card', label: 'Tarjeta en línea (Stripe)', count: 1, total: 1124 },
    { key: 'stripe_oxxo', label: 'OXXO (Stripe)', count: 1, total: 562.5 },
  ],
  orders: [
    order(),
    order({
      id: 'o-2',
      orderNumber: 'TL2611150348',
      total: 562.5,
      units: 2,
      paymentKey: 'stripe_oxxo',
      paymentLabel: 'OXXO (Stripe)',
      paymentReference: '9300012345678901',
    }),
  ],
  ...over,
});

describe('pedidos en línea en el corte', () => {
  it('nunca se suman a la caja: van aparte y el total de la sucursal es la suma de los dos', () => {
    const summary = { totalAmount: 5307, onlineOrders: block() };
    expect(corteTotals(summary)).toEqual({
      register: 5307,
      online: 1686.5,
      onlineCount: 2,
      branch: 6993.5,
    });
  });

  it('sin pedidos en línea, o con un servidor que aún no los manda, el corte queda como siempre', () => {
    expect(onlineOrdersOf({})).toBeNull();
    expect(onlineOrdersOf(null)).toBeNull();
    expect(onlineOrdersOf({ onlineOrders: block({ count: 0, total: 0, orders: [], byPayment: [] }) })).toBeNull();
    expect(corteTotals({ totalAmount: 5307 })).toEqual({
      register: 5307,
      online: 0,
      onlineCount: 0,
      branch: 5307,
    });
    expect(corteOnlinePrint({ totalAmount: 5307 })).toBeNull();
    expect(onlineNotice({})).toBeNull();
    expect(onlineNotice({ onlineOrders: block() })).toBeNull();
  });

  it('en el corte de una sola caja no vienen y se dice por qué; si fallaron, también', () => {
    const filtered = block({ included: false, reason: 'register_filter', count: 0, total: 0, orders: [], byPayment: [] });
    expect(onlineOrdersOf({ onlineOrders: filtered })).toBeNull();
    expect(onlineNotice({ onlineOrders: filtered })).toContain('Todas las cajas');
    const failed = block({ included: false, reason: 'error', count: 0, total: 0, orders: [], byPayment: [] });
    expect(onlineNotice({ onlineOrders: failed })).toContain('No se pudieron leer');
    // Un bloque que no vino completo no cambia el total de la sucursal.
    expect(corteTotals({ totalAmount: 100, onlineOrders: failed }).branch).toBe(100);
  });

  it('cada pedido dice con qué se cobró; la referencia acompaña al OXXO', () => {
    const [card, oxxo] = block().orders;
    expect(onlinePaymentText(card)).toBe('Tarjeta en línea (Stripe)');
    expect(onlinePaymentText(oxxo)).toBe('OXXO (Stripe) · ref. 9300012345678901');
    expect(onlineDeliveryText(card)).toBe('Listo para recoger · Recoger en sucursal');
    expect(
      onlineDeliveryText(
        order({ deliveryLabel: 'Entregado', receivedByName: 'JOSE JAVIER' }),
      ),
    ).toBe('Entregado · Recoger en sucursal · recibió JOSE JAVIER');
    expect(onlineDeliveryText(order({ deliveryMode: 'shipping', deliveryLabel: 'Enviado' }))).toBe(
      'Enviado · Envío a domicilio',
    );
  });

  it('el ticket térmico lleva el resumen sin acentos y el total de la sucursal', () => {
    const print = corteOnlinePrint({ totalAmount: 5307, onlineOrders: block() });
    expect(print).toEqual({
      count: 2,
      total: 1686.5,
      branchTotal: 6993.5,
      payments: [
        { label: 'Tarjeta (Stripe)', count: 1, amount: 1124 },
        { label: 'OXXO (Stripe)', count: 1, amount: 562.5 },
      ],
      orders: [
        { orderNumber: 'TL2611150347', tag: 'TARJ', total: 1124 },
        { orderNumber: 'TL2611150348', tag: 'OXXO', total: 562.5 },
      ],
    });
    expect(printable('Pedido en línea (sin forma de pago registrada)')).toBe(
      'Pedido en linea (sin forma de pago registrada)',
    );
    expect(printable('Mercado Pago (en línea) ñ')).toBe('Mercado Pago (en linea) n');
  });
});
