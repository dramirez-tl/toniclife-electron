// La hoja de surtido y el comprobante de entrega de un pedido en línea dicen cuáles piezas son
// de REGALO (promociones). Caso Naucalpan, 17-nov-2026: el pedido TL2611170019 traía su 3x2 y
// la hoja imprimía el regalo como un renglón más, sin decirlo; la sucursal creyó que faltaba.
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => '.', isPackaged: false, getAppPath: () => '.' },
  nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
}));

import {
  buildPickupOrderReceiptBytes,
  buildPickupOrderReceiptHtml,
  type PickupOrderReceiptInput,
} from '../../electron/receipts';
import { buildPickupReceiptPayload } from './pickupOrders';
import type { PickupOrderDetail, PickupOrderItem } from '@/types/pickupOrders';

const row = (
  n: number,
  sku: string,
  name: string,
  quantity: number,
  unitPrice: number,
): PickupOrderItem => ({
  id: `r-${n}`,
  productId: `p-${sku}`,
  productSku: sku,
  productName: name,
  productType: 'simple',
  quantity,
  unitPrice,
  total: quantity * unitPrice,
});

/** El pedido del caso: 3x2 en tres sobres; Mgo Life y Tnc Clin sin promoción (2 piezas). */
const ORDER: PickupOrderDetail = {
  id: 'e-1',
  status: 'pending',
  statusLabel: 'Por surtir',
  kind: 'order',
  deliveryMode: 'pickup',
  orderId: 'o-1',
  orderNumber: 'TL2611170019',
  saleNumber: 'TL2611170019',
  saleTotal: 2399,
  currencyCode: 'MXN',
  customerId: 'c-1',
  customerNumber: '132681',
  customerName: 'MARIA PEREZ NUÑEZ',
  recipientName: 'MARIA PEREZ NUÑEZ',
  recipientPhone: '+525500000000',
  notes: null,
  warehouseNotes: null,
  requestedAt: '2026-11-17T15:29:00.000Z',
  readyAt: null,
  readyByName: null,
  deliveredAt: null,
  deliveredByName: null,
  receivedByName: null,
  handoffTerminal: null,
  cancelledAt: null,
  cancelReason: null,
  itemsCount: 8,
  itemsUnits: 20,
  items: [
    row(1, '6296', 'Mgo Life 30 Caps.', 2, 631),
    row(2, '8647', 'Tnc Clin 60 Caps.', 2, 406),
    row(3, '9570M', 'Os 436 Sobre c3 Tabs', 4, 41),
    row(4, '9570M', 'Os 436 Sobre c3 Tabs', 2, 0),
    row(5, '8203M', 'Xuca Gold - Sobre c 3 Caps. -', 4, 17),
    row(6, '8203M', 'Xuca Gold - Sobre c 3 Caps. -', 2, 0),
    row(7, '8210M', 'Energy Gold - Sobre con 3 Caps.', 3, 31),
    row(8, '8210M', 'Energy Gold - Sobre con 3 Caps.', 1, 0),
  ],
};

const input = (
  mode: 'picking' | 'handoff',
  paperWidth: 58 | 80,
  order: PickupOrderDetail = ORDER,
): PickupOrderReceiptInput => ({
  ...buildPickupReceiptPayload(order, mode, { branchName: 'Naucalpan TL' }),
  paperWidth,
  textLogo: true,
});

/** Texto de la hoja sin etiquetas, un renglón por línea. */
const textOf = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

describe('hoja de surtido con piezas de regalo', () => {
  it('80 mm: cada renglón de regalo lo dice y los pagados no', () => {
    const lines = textOf(buildPickupOrderReceiptHtml(input('picking', 80)));
    expect(lines).toContain('[ ] 4 x (9570M) Os 436 Sobre c3 Tabs');
    expect(lines).toContain('[ ] 2 x (9570M) Os 436 Sobre c3 Tabs (REGALO)');
    expect(lines).toContain('[ ] 2 x (6296) Mgo Life 30 Caps.');
    // Tres renglones de regalo, ni uno más.
    expect(lines.filter((l) => l.includes('(REGALO)'))).toHaveLength(3);
  });

  it('el total dice cuántas de las piezas son de regalo', () => {
    const lines = textOf(buildPickupOrderReceiptHtml(input('picking', 80)));
    expect(lines).toContain('Productos 8');
    expect(lines).toContain('Piezas 20');
    expect(lines).toContain('De regalo (incluidas) 5');
  });

  it('58 mm: si "(REGALO)" no cabe junto al nombre baja a su propio renglón, nunca se pierde', () => {
    const lines = textOf(buildPickupOrderReceiptHtml(input('picking', 58)));
    expect(lines.filter((l) => l.includes('(REGALO)'))).toHaveLength(3);
    // Ningún renglón rebasa el ancho del papel (32 columnas).
    const raw = buildPickupOrderReceiptBytes(input('picking', 58)).toString('latin1');
    for (const line of raw.split('\n')) {
      if (line.includes('REGALO')) expect(line.replace(/[^\x20-\xff]/g, '').length).toBeLessThanOrEqual(32);
    }
  });

  it('el comprobante de entrega también lo dice', () => {
    const lines = textOf(
      buildPickupOrderReceiptHtml(
        input('handoff', 80, {
          ...ORDER,
          status: 'delivered',
          statusLabel: 'Entregado',
          receivedByName: 'MARIA PEREZ NUÑEZ',
          deliveredAt: '2026-11-17T18:00:00.000Z',
        }),
      ),
    );
    expect(lines).toContain('[x] 1 x (8210M) Energy Gold - Sobre con 3');
    expect(lines.filter((l) => l.includes('(REGALO)'))).toHaveLength(3);
    expect(lines).toContain('De regalo (incluidas) 5');
  });

  it('un pedido sin promociones queda como siempre', () => {
    const plain: PickupOrderDetail = {
      ...ORDER,
      items: ORDER.items.filter((it) => it.unitPrice > 0),
      itemsCount: 5,
      itemsUnits: 15,
    };
    const lines = textOf(buildPickupOrderReceiptHtml(input('picking', 80, plain)));
    expect(lines.some((l) => l.includes('REGALO') || l.includes('regalo'))).toBe(false);
    expect(lines).toContain('Piezas 15');
  });
});
