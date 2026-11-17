// El ticket del corte con pedidos en línea: van aparte de la caja y con el total de la sucursal.
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => '.', isPackaged: false, getAppPath: () => '.' },
  nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
}));

import { buildCorteReceiptHtml, type CorteReceiptInput } from '../../electron/receipts';

const corte = (over: Partial<CorteReceiptInput> = {}): CorteReceiptInput => ({
  branchName: 'Irapuato Alvaro Obregon TL',
  date: '2026-11-13',
  paperWidth: 80,
  textLogo: true,
  currencySymbol: '$',
  totalSales: 2,
  totalAmount: 5307,
  averageTicket: 2653.5,
  itemsSold: 16,
  totalRefunds: 0,
  refundsCount: 0,
  payments: [
    { label: 'Efectivo', amount: 4472 },
    { label: 'Tarjeta', amount: 835 },
  ],
  sales: [
    { saleNumber: '254-20261113-0001', createdAt: '2026-11-13T16:52:00.000Z', total: 4472 },
    { saleNumber: '254-20261113-0002', createdAt: '2026-11-13T23:31:00.000Z', total: 835 },
  ],
  ...over,
});

/** Texto del ticket sin etiquetas, un renglón por línea. */
const textOf = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

describe('ticket del corte', () => {
  it('sin pedidos en línea queda como siempre', () => {
    const lines = textOf(buildCorteReceiptHtml(corte()));
    expect(lines.some((l) => l.includes('PEDIDOS EN LINEA'))).toBe(false);
    expect(lines.some((l) => l.includes('TOTAL SUCURSAL'))).toBe(false);
    expect(lines).toContain('Monto total $5307.00');
  });

  it('con pedidos en línea los imprime aparte, con su cobro y el total de la sucursal', () => {
    const lines = textOf(
      buildCorteReceiptHtml(
        corte({
          online: {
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
          },
        }),
      ),
    );
    // La caja no cambia.
    expect(lines).toContain('Monto total $5307.00');
    expect(lines).toContain('Efectivo $4472.00');
    const at = lines.indexOf('PEDIDOS EN LINEA (2)');
    expect(at).toBeGreaterThan(-1);
    expect(lines.slice(at, at + 10)).toEqual([
      'PEDIDOS EN LINEA (2)',
      'Cobrados en la tienda en linea.',
      'No entran a la caja.',
      'Tarjeta (Stripe) (1) $1124.00',
      'OXXO (Stripe) (1) $562.50',
      'Total en linea $1686.50',
      'TOTAL SUCURSAL $6993.50',
      '(caja + pedidos en linea)',
      'TL2611150347 TARJ $1124.00',
      'TL2611150348 OXXO $562.50',
    ]);
    // Va antes de la lista de ventas de la caja.
    expect(at).toBeLessThan(lines.findIndex((l) => l.startsWith('VENTAS DEL DIA')));
  });

  it('en papel de 58 mm el folio del pedido no se corta', () => {
    const lines = textOf(
      buildCorteReceiptHtml(
        corte({
          paperWidth: 58,
          online: {
            count: 1,
            total: 1124,
            branchTotal: 6431,
            payments: [{ label: 'Tarjeta (Stripe)', count: 1, amount: 1124 }],
            orders: [{ orderNumber: 'TL2611150347', tag: 'TARJ', total: 1124 }],
          },
        }),
      ),
    );
    expect(lines).toContain('TL2611150347 TARJ $1124.00');
    expect(lines).toContain('TOTAL SUCURSAL $6431.00');
  });
});
