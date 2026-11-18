// shipments.test.ts - ENVÍOS a domicilio de Call Center (17-nov-2026): lo que la
// caja manda para abrir o corregir un envío, el borrador que lleva en el
// carrito, qué pasa con un envío que se deja y cuándo se vuelve a la entrega
// sencilla de antes.

import { describe, expect, it } from 'vitest';
import { AxiosError, type AxiosResponse } from 'axios';
import { draftToInput } from '@/lib/deliveries';
import {
  checkoutVerb,
  deliveryPanelActions,
  deliveryPanelTooltip,
  deliveryPlaceText,
  draftToShipmentInput,
  draftToShipmentUpdate,
  hasQueuedSale,
  isProvisionalSaleNumber,
  isShipmentDraft,
  isShipmentRejectionMessage,
  isShipmentsNotInstalled,
  isShipmentsUnavailable,
  isShipmentsUnavailableUnexpected,
  liveSaleNumbers,
  replaceShipmentSale,
  salesText,
  shipmentAskKind,
  shipmentCountsText,
  shipmentLeaveAction,
  shipmentSalesCountText,
  shipmentStateText,
  shipmentToDraft,
  tabCloseDeliveryText,
  tabCloseQuestion,
  unitsText,
  withShipmentSale,
} from '@/lib/shipments';
import type { DeliveryDraft, PosShipment } from '@/types/deliveries';

const savedDraft: DeliveryDraft = {
  customerId: 'cust-laura',
  recipientName: '  Marta Luna ',
  recipientPhone: '4612223344',
  addressId: 'addr-1',
  street: 'Av. Juárez',
  extNumber: '12',
  city: 'Celaya',
  state: 'Guanajuato',
  zipCode: '38000',
  notes: 'Entregar por la tarde',
  addressText: 'Av. Juárez #12, 38000 Celaya, Guanajuato',
};

const inlineDraft: DeliveryDraft = {
  customerId: 'cust-laura',
  recipientName: 'Rosa Díaz',
  street: ' Priv. Las  Flores ',
  extNumber: '8',
  intNumber: '',
  neighborhood: undefined,
  city: 'Silao',
  state: 'Guanajuato',
  zipCode: '36100',
  countryId: 'mx',
  reference: 'Portón negro',
  addressText: 'Priv. Las Flores #8, 36100 Silao, Guanajuato',
  noTicket: true,
};

const shipment = (over: Partial<PosShipment> = {}): PosShipment => ({
  id: 'ship-1',
  shipmentKey: 'key-1',
  folio: 'ENV-2026-000123',
  status: 'open',
  statusLabel: 'En captura',
  stage: 'open',
  stageLabel: 'En captura',
  canAddSales: true,
  fulfillBranchId: 'b-164',
  fulfillBranchCode: '164',
  fulfillBranchName: 'Irapuato Call Center',
  recipientName: 'Marta Luna',
  recipientPhone: '4612223344',
  street: 'Av. Juárez',
  extNumber: '12',
  intNumber: null,
  neighborhood: 'Centro',
  city: 'Celaya',
  state: 'Guanajuato',
  zipCode: '38000',
  countryId: 'mx',
  reference: null,
  addressText: 'Av. Juárez #12, Col. Centro, 38000 Celaya, Guanajuato, México',
  notes: 'Entregar por la tarde',
  noTicket: false,
  openedById: 'u-1',
  openedByName: 'Karla Ruiz',
  openedAt: '2026-11-17T16:00:00.000Z',
  closedAt: null,
  closedHow: null,
  changedAfterCloseAt: null,
  salesCount: 2,
  unitsTotal: 9,
  sales: [
    {
      deliveryId: 'd-1',
      saleId: 's-1',
      saleNumber: '164-20261117-0012',
      saleStatus: 'completed',
      deliveryStatus: 'pending',
      customerNumber: '2020562',
      customerName: 'LAURA MENDEZ',
      total: 500,
      units: 5,
    },
    {
      deliveryId: 'd-2',
      saleId: 's-2',
      saleNumber: '164-20261117-0013',
      saleStatus: 'cancelled',
      deliveryStatus: 'cancelled',
      customerNumber: '2020595',
      customerName: 'PEDRO SALAS',
      total: 400,
      units: 4,
    },
    {
      deliveryId: 'd-3',
      saleId: 's-3',
      saleNumber: '164-20261117-0014',
      saleStatus: 'completed',
      deliveryStatus: 'pending',
      customerNumber: '2020595',
      customerName: 'PEDRO SALAS',
      total: 400,
      units: 4,
    },
  ],
  ...over,
});

const httpError = (status: number, message?: unknown) =>
  new AxiosError('x', 'ERR', undefined, undefined, {
    status,
    data: message === undefined ? {} : { message },
  } as AxiosResponse);

describe('abrir el envío', () => {
  it('con una dirección guardada manda solo su id (el servidor la copia)', () => {
    expect(draftToShipmentInput(savedDraft, 'b-164')).toEqual({
      fulfillBranchId: 'b-164',
      recipientName: 'Marta Luna',
      recipientPhone: '4612223344',
      addressId: 'addr-1',
      notes: 'Entregar por la tarde',
      noTicket: false,
    });
  });

  it('con el domicilio escrito a mano manda los campos limpios y "sin ticket"', () => {
    expect(draftToShipmentInput(inlineDraft, 'b-164')).toEqual({
      fulfillBranchId: 'b-164',
      recipientName: 'Rosa Díaz',
      recipientPhone: undefined,
      street: 'Priv. Las Flores',
      extNumber: '8',
      intNumber: undefined,
      neighborhood: undefined,
      city: 'Silao',
      state: 'Guanajuato',
      zipCode: '36100',
      countryId: 'mx',
      reference: 'Portón negro',
      notes: undefined,
      noTicket: true,
    });
  });
});

describe('corregir el destino', () => {
  it('teléfono y notas viajan vacíos para poder borrarlos', () => {
    expect(draftToShipmentUpdate(inlineDraft)).toMatchObject({
      recipientName: 'Rosa Díaz',
      recipientPhone: '',
      street: 'Priv. Las Flores',
      notes: '',
      noTicket: true,
    });
    expect(draftToShipmentUpdate(savedDraft)).toEqual({
      recipientName: 'Marta Luna',
      recipientPhone: '4612223344',
      addressId: 'addr-1',
      notes: 'Entregar por la tarde',
      noTicket: false,
    });
  });

  it('si no se tocó el domicilio, no viaja: solo quién recibe, teléfono, notas y "sin ticket"', () => {
    // Un domicilio que ya tenía el envío (p. ej. una dirección migrada sin número exterior)
    // no se vuelve a mandar ni a validar por corregir solo el nombre.
    expect(draftToShipmentUpdate({ ...inlineDraft, recipientName: 'Mario Díaz' }, { withAddress: false })).toEqual({
      recipientName: 'Mario Díaz',
      recipientPhone: '',
      notes: '',
      noTicket: true,
    });
    expect(draftToShipmentUpdate(savedDraft, { withAddress: false })).not.toHaveProperty('addressId');
  });
});

describe('el envío en el carrito', () => {
  it('toma el destino y las ventas vivas del servidor y sirve para cualquier distribuidor', () => {
    const draft = shipmentToDraft(shipment(), 'cust-laura');
    expect(draft).toMatchObject({
      customerId: 'cust-laura',
      consolidated: true,
      shipmentId: 'ship-1',
      shipmentKey: 'key-1',
      shipmentFolio: 'ENV-2026-000123',
      shipmentStatus: 'open',
      recipientName: 'Marta Luna',
      recipientPhone: '4612223344',
      street: 'Av. Juárez',
      city: 'Celaya',
      zipCode: '38000',
      notes: 'Entregar por la tarde',
      noTicket: false,
      addressText: 'Av. Juárez #12, Col. Centro, 38000 Celaya, Guanajuato, México',
    });
    // La cancelada no cuenta.
    expect(draft.shipmentSales).toEqual(['164-20261117-0012', '164-20261117-0014']);
    expect(draft.addressId).toBeUndefined();
    expect(isShipmentDraft(draft)).toBe(true);
    expect(liveSaleNumbers(shipment())).toHaveLength(2);
  });

  it('la venta lleva la clave del envío y NUNCA la dirección guardada de un distribuidor', () => {
    const active: DeliveryDraft = {
      ...savedDraft,
      consolidated: true,
      shipmentId: 'ship-1',
      shipmentKey: 'key-1',
      shipmentFolio: 'ENV-2026-000123',
    };
    const input = draftToInput(active);
    expect(input.shipmentKey).toBe('key-1');
    expect(input.addressId).toBeUndefined();
    expect(input.recipientName).toBe('  Marta Luna ');
    // La entrega sencilla de antes sí manda su dirección guardada.
    expect(draftToInput(savedDraft).addressId).toBe('addr-1');
    expect(isShipmentDraft(savedDraft)).toBe(false);
  });

  it('suma la venta cobrada sin repetir el folio', () => {
    const empty = shipmentToDraft(shipment({ sales: [] }), 'c');
    const one = withShipmentSale(empty, '164-20261117-0020');
    expect(one.shipmentSales).toEqual(['164-20261117-0020']);
    expect(withShipmentSale(one, '164-20261117-0020')).toBe(one);
    expect(withShipmentSale(one, '164-20261117-0021').shipmentSales).toEqual([
      '164-20261117-0020',
      '164-20261117-0021',
    ]);
    expect(empty.shipmentSales).toEqual([]);
  });
});

describe('dejar un envío', () => {
  it('el que abrió esta caja: con ventas se termina, vacío se descarta, terminado o suelto no hace nada', () => {
    const withSales = shipmentToDraft(shipment(), 'c');
    const empty = shipmentToDraft(shipment({ sales: [] }), 'c');
    const closed = shipmentToDraft(shipment({ status: 'closed' }), 'c');
    expect(shipmentLeaveAction(withSales)).toBe('close');
    expect(shipmentLeaveAction(empty)).toBe('discard');
    expect(shipmentLeaveAction(closed)).toBe('none');
    expect(shipmentLeaveAction(savedDraft)).toBe('none');
    expect(shipmentLeaveAction(null)).toBe('none');
  });

  it('uno al que la caja se SUMÓ (lo abrió otra agente) nunca se termina ni se descarta solo', () => {
    const joinedWithSales = shipmentToDraft(shipment(), 'c', { joined: true });
    const joinedEmpty = shipmentToDraft(shipment({ sales: [] }), 'c', { joined: true });
    expect(joinedWithSales.shipmentJoined).toBe(true);
    expect(joinedWithSales.shipmentOpenedByName).toBe('Karla Ruiz');
    expect(shipmentLeaveAction(joinedWithSales)).toBe('none');
    expect(shipmentLeaveAction(joinedEmpty)).toBe('none');
    // Aunque en esta caja se le haya cobrado una venta.
    expect(shipmentLeaveAction(withShipmentSale(joinedEmpty, '164-20261117-0030'))).toBe('none');
    // Por defecto el envío es de quien lo abre.
    expect(shipmentToDraft(shipment(), 'c').shipmentJoined).toBe(false);
  });

  it('botones del recuadro: terminar solo el propio con ventas; la X suelta el ajeno y descarta el propio vacío', () => {
    const own = shipmentToDraft(shipment({ sales: [] }), 'c');
    expect(deliveryPanelActions(own)).toMatchObject({ canFinish: false, canRemove: true });
    expect(deliveryPanelActions(own).removeTitle).toContain('se descarta');
    expect(deliveryPanelActions(withShipmentSale(own, '164-20261117-0030'))).toMatchObject({
      canFinish: true,
      canRemove: false,
    });
    const joined = shipmentToDraft(shipment(), 'c', { joined: true });
    expect(deliveryPanelActions(joined)).toMatchObject({ canFinish: false, canRemove: true });
    expect(deliveryPanelActions(joined).removeTitle).toContain('el envío sigue como está');
    // Entrega suelta de las de antes.
    expect(deliveryPanelActions(savedDraft)).toEqual({
      canFinish: false,
      canRemove: true,
      removeTitle: 'Quitar la entrega (venta de mostrador)',
    });
    // Uno ya terminado, propio o ajeno, solo se suelta: no hay nada que terminar.
    for (const joined of [false, true]) {
      const closed = shipmentToDraft(shipment({ status: 'closed' }), 'c', { joined });
      expect(deliveryPanelActions(closed)).toEqual({
        canFinish: false,
        canRemove: true,
        removeTitle: 'Dejar de agregar ventas a este envío (ya está terminado)',
      });
    }
  });

  it('qué pregunta la caja al cobrar: según de quién es el envío', () => {
    expect(shipmentAskKind(shipmentToDraft(shipment(), 'c'))).toBe('own');
    expect(shipmentAskKind(shipmentToDraft(shipment(), 'c', { joined: true }))).toBe('joined_open');
    // Ya terminado (propio o ajeno): no se ofrece terminarlo otra vez.
    expect(shipmentAskKind(shipmentToDraft(shipment({ status: 'closed' }), 'c', { joined: true }))).toBe(
      'closed',
    );
    expect(shipmentAskKind(shipmentToDraft(shipment({ status: 'closed' }), 'c'))).toBe('closed');
  });

  it('al cerrar un pedido se dice qué pasa con su envío', () => {
    const own = shipmentToDraft(shipment({ sales: [] }), 'c');
    expect(tabCloseDeliveryText(null)).toBeNull();
    expect(tabCloseDeliveryText(savedDraft)).toBe('una entrega a domicilio confirmada, que se descarta');
    expect(tabCloseDeliveryText(own)).toBe('el envío ENV-2026-000123 sin ventas, que se descarta');
    expect(tabCloseDeliveryText(withShipmentSale(own, '164-20261117-0030'))).toBe(
      'el envío ENV-2026-000123 con 1 venta ya cobrada, que se termina para que Almacén lo surta',
    );
    expect(tabCloseDeliveryText(shipmentToDraft(shipment(), 'c'))).toBe(
      'el envío ENV-2026-000123 con 2 ventas ya cobradas, que se termina para que Almacén lo surta',
    );
    expect(tabCloseDeliveryText(shipmentToDraft(shipment(), 'c', { joined: true }))).toBe(
      'el envío ENV-2026-000123, que sigue como está',
    );
  });

  it('la pregunta completa al cerrar un pedido', () => {
    const own = withShipmentSale(shipmentToDraft(shipment({ sales: [] }), 'c'), '164-20261117-0030');
    expect(tabCloseQuestion({ units: 1, customerName: 'PEDRO SALAS', delivery: own })).toBe(
      'Este pedido (PEDRO SALAS) tiene 1 pieza sin cobrar, y el envío ENV-2026-000123 con 1 venta ya cobrada, que se termina para que Almacén lo surta. ¿Cerrar el pedido?',
    );
    // Sin productos no se habla de piezas.
    expect(tabCloseQuestion({ units: 0, customerName: null, delivery: own })).toBe(
      'Este pedido tiene el envío ENV-2026-000123 con 1 venta ya cobrada, que se termina para que Almacén lo surta. ¿Cerrar el pedido?',
    );
    // Sin entrega, solo las piezas.
    expect(tabCloseQuestion({ units: 3, customerName: 'LAURA MENDEZ', delivery: null })).toBe(
      'Este pedido (LAURA MENDEZ) tiene 3 piezas sin cobrar. ¿Cerrar el pedido?',
    );
  });
});

describe('venta guardada sin conexión', () => {
  it('cuenta para su envío con el folio provisional y luego toma el folio real', () => {
    const own = shipmentToDraft(shipment({ sales: [] }), 'c');
    const queued = withShipmentSale(own, 'PROV-164-20261117-101500');
    expect(isProvisionalSaleNumber('PROV-164-20261117-101500')).toBe(true);
    expect(isProvisionalSaleNumber('164-20261117-0031')).toBe(false);
    expect(hasQueuedSale(queued)).toBe(true);
    expect(hasQueuedSale(own)).toBe(false);
    expect(hasQueuedSale(null)).toBe(false);
    // Con la venta en la cola el envío no se descarta por parecer vacío.
    expect(shipmentLeaveAction(queued)).toBe('close');
    expect(deliveryPanelActions(queued).canRemove).toBe(false);

    const synced = replaceShipmentSale(queued, 'PROV-164-20261117-101500', '164-20261117-0031');
    expect(synced.shipmentSales).toEqual(['164-20261117-0031']);
    expect(hasQueuedSale(synced)).toBe(false);
    // Otro envío (no lleva ese provisional) queda igual.
    expect(replaceShipmentSale(own, 'PROV-164-20261117-101500', '164-20261117-0031')).toBe(own);
    // Si el folio real ya estaba, no se repite.
    const both = withShipmentSale(queued, '164-20261117-0031');
    expect(
      replaceShipmentSale(both, 'PROV-164-20261117-101500', '164-20261117-0031').shipmentSales,
    ).toEqual(['164-20261117-0031']);
  });

});

describe('servidor sin envíos con folio', () => {
  it('la ruta no existe o falta la migración 211: se vuelve a la entrega sencilla, sin alarma', () => {
    const missing = httpError(404);
    const migration = httpError(
      400,
      'Los envíos requieren la migración 211 (pos_shipments). Aplícala y reintenta.',
    );
    expect(isShipmentsUnavailable(missing)).toBe(true);
    expect(isShipmentsUnavailable(migration)).toBe(true);
    expect(isShipmentsUnavailableUnexpected(missing)).toBe(false);
    expect(isShipmentsUnavailableUnexpected(migration)).toBe(false);
    // Solo esto es "el servidor todavía no tiene los envíos" (lo que dice el buscador).
    expect(isShipmentsNotInstalled(missing)).toBe(true);
    expect(isShipmentsNotInstalled(migration)).toBe(true);
    expect(isShipmentsNotInstalled(httpError(500))).toBe(false);
    expect(isShipmentsNotInstalled(httpError(403, 'Forbidden'))).toBe(false);
  });

  it('sin permiso o con error del servidor: también entrega sencilla, pero se avisa', () => {
    for (const err of [httpError(403, 'Forbidden'), httpError(500), httpError(502)]) {
      expect(isShipmentsUnavailable(err)).toBe(true);
      expect(isShipmentsUnavailableUnexpected(err)).toBe(true);
    }
  });

  it('un rechazo por los datos capturados o la red caída NO cuentan: se corrige o se reintenta', () => {
    expect(
      isShipmentsUnavailable(
        httpError(400, 'El domicilio de entrega necesita al menos calle y ciudad o código postal.'),
      ),
    ).toBe(false);
    expect(isShipmentsUnavailable(httpError(400, ['recipientName must be longer']))).toBe(false);
    expect(isShipmentsUnavailable(new AxiosError('Network Error'))).toBe(false);
    expect(isShipmentsUnavailable(new Error('x'))).toBe(false);
    expect(isShipmentsUnavailableUnexpected(new AxiosError('Network Error'))).toBe(false);
  });
});

describe('rechazo del servidor por el envío', () => {
  it('reconoce el mensaje que empieza con el folio del envío', () => {
    expect(
      isShipmentRejectionMessage(
        'Envío ENV-2026-000123: Almacén ya lo tiene listo para envío; abre un envío nuevo para esta venta.',
      ),
    ).toBe(true);
    expect(isShipmentRejectionMessage('Envío ENV-2027-000001: Ese envío se descartó; abre uno nuevo.')).toBe(
      true,
    );
  });

  it('cualquier otro rechazo no es del envío', () => {
    expect(isShipmentRejectionMessage('Stock insuficiente para JIMMY COFFEE')).toBe(false);
    expect(isShipmentRejectionMessage('El envío consolidado ya está enviado; abre uno nuevo.')).toBe(false);
    expect(isShipmentRejectionMessage('')).toBe(false);
    expect(isShipmentRejectionMessage(null)).toBe(false);
  });
});

describe('textos', () => {
  it('botón de cobro', () => {
    expect(checkoutVerb(false, null)).toBe('Cobrar');
    expect(checkoutVerb(true, null)).toBe('Cobrar y enviar a domicilio');
    expect(checkoutVerb(true, savedDraft)).toBe('Cobrar y enviar a domicilio');
    expect(checkoutVerb(true, { shipmentFolio: 'ENV-2026-000123', consolidated: true })).toBe(
      'Cobrar y agregar al envío',
    );
    expect(checkoutVerb(true, { consolidated: true })).toBe('Cobrar y sumar al envío');
  });

  it('conteos y estado', () => {
    expect(shipmentCountsText(1, 1)).toBe('1 venta · 1 pza');
    expect(shipmentCountsText(3, 41)).toBe('3 ventas · 41 pzas');
    expect(shipmentCountsText(0, 0)).toBe('0 ventas · 0 pzas');
    expect(unitsText(1)).toBe('1 pza');
    expect(unitsText(2.5)).toBe('2.5 pzas');
    expect(salesText(1)).toBe('1 venta');
    expect(salesText(4)).toBe('4 ventas');
    expect(shipmentStateText(shipment())).toBe('En captura');
    expect(
      shipmentStateText(shipment({ status: 'closed', stage: 'to_pack', stageLabel: 'Por surtir' })),
    ).toBe('Terminado · por surtir');
  });

  it('recuadro del carrito: a dónde va en corto, cuántas ventas, y todo el detalle al pasar el cursor', () => {
    const own = shipmentToDraft(shipment({ sales: [] }), 'c');
    expect(deliveryPlaceText(own)).toBe('Celaya, Guanajuato · C.P. 38000');
    expect(deliveryPlaceText({ ...own, zipCode: undefined })).toBe('Celaya, Guanajuato');
    // Sin ciudad ni estado, el domicilio completo.
    expect(deliveryPlaceText({ ...own, city: undefined, state: undefined })).toBe(own.addressText);
    // El conteo va aparte del lugar, para que no se corte en el recuadro angosto.
    expect(shipmentSalesCountText(own)).toBe('sin ventas aún');
    expect(shipmentSalesCountText(withShipmentSale(own, '164-20261117-0030'))).toBe('1 venta');
    expect(shipmentSalesCountText(shipmentToDraft(shipment(), 'c'))).toBe('2 ventas');
    // La entrega suelta no habla de ventas.
    expect(shipmentSalesCountText(savedDraft)).toBeNull();
    expect(deliveryPlaceText(savedDraft)).toBe('Celaya, Guanajuato · C.P. 38000');

    const tip = deliveryPanelTooltip({
      ...shipmentToDraft(shipment(), 'c', { joined: true }),
      noTicket: true,
    });
    expect(tip.split('\n')).toEqual([
      'Envío ENV-2026-000123',
      'Recibe Marta Luna · 4612223344',
      'Av. Juárez #12, Col. Centro, 38000 Celaya, Guanajuato, México',
      'Sin ticket y sin nota',
      'Ventas: 164-20261117-0012, 164-20261117-0014',
      'Lo abrió Karla Ruiz',
    ]);
    expect(deliveryPanelTooltip(savedDraft).split('\n')).toEqual([
      'Entrega a domicilio',
      'Recibe   Marta Luna  · 4612223344',
      'Av. Juárez #12, 38000 Celaya, Guanajuato',
    ]);
  });
});
