// lib/shipments.ts — Reglas puras del ENVÍO a domicilio de Call Center (API mig 211).
//
// Un envío es UN paquete a UN destino con una o varias ventas (una por
// distribuidor: cada quien conserva su folio, sus puntos y su ticket). Call
// Center lo abre al confirmar a dónde va el pedido; al cobrar, la caja pregunta
// si va otra venta en el mismo envío y, si no, lo termina para que Almacén lo
// surta. Otra agente puede SUMARSE a un envío abierto desde el buscador: ese
// envío no es suyo, así que su caja nunca lo termina ni lo descarta sola.
// Aquí vive la traducción entre el envío del servidor y el borrador que la caja
// lleva en el carrito, sin red ni React para poder probarla.

import axios from 'axios';
import type {
  CreateShipmentInput,
  DeliveryDraft,
  PosShipment,
  UpdateShipmentInput,
} from '@/types/deliveries';

const clean = (v: string | null | undefined): string | undefined => {
  const t = (v ?? '').replace(/\s+/g, ' ').trim();
  return t ? t : undefined;
};

/** "1 pza" / "41 pzas" */
export function unitsText(units: number): string {
  const u = Math.round(units * 100) / 100;
  return `${u} ${u === 1 ? 'pza' : 'pzas'}`;
}

/** "1 venta" / "3 ventas" */
export function salesText(sales: number): string {
  return `${sales} ${sales === 1 ? 'venta' : 'ventas'}`;
}

/** "1 venta · 1 pza" / "3 ventas · 41 pzas" */
export function shipmentCountsText(sales: number, units: number): string {
  return `${salesText(sales)} · ${unitsText(units)}`;
}

/** Folios de las ventas vivas del envío (sin las canceladas), en orden de captura. */
export function liveSaleNumbers(shipment: Pick<PosShipment, 'sales'>): string[] {
  return shipment.sales
    .filter((s) => s.deliveryStatus !== 'cancelled' && s.saleStatus !== 'cancelled')
    .map((s) => s.saleNumber);
}

/** Domicilio del borrador: la dirección guardada o, si no, los campos sueltos. */
function addressOf(draft: DeliveryDraft): Partial<CreateShipmentInput> {
  if (draft.addressId) return { addressId: draft.addressId };
  return {
    street: clean(draft.street) ?? '',
    extNumber: clean(draft.extNumber),
    intNumber: clean(draft.intNumber),
    neighborhood: clean(draft.neighborhood),
    city: clean(draft.city),
    state: clean(draft.state),
    zipCode: clean(draft.zipCode),
    countryId: draft.countryId,
    reference: clean(draft.reference),
  };
}

/** Lo que la caja manda para ABRIR el envío con el destino recién confirmado. */
export function draftToShipmentInput(
  draft: DeliveryDraft,
  fulfillBranchId: string,
): CreateShipmentInput {
  return {
    fulfillBranchId,
    recipientName: draft.recipientName.trim(),
    recipientPhone: clean(draft.recipientPhone),
    ...addressOf(draft),
    notes: clean(draft.notes),
    noTicket: draft.noTicket === true,
  };
}

/**
 * Lo que la caja manda para CORREGIR el destino de un envío ya abierto. Teléfono
 * y notas viajan aunque vengan vacíos (así se borran); el servidor ignora lo
 * que quedó igual, así que confirmar sin cambios no avisa a Almacén. Con
 * `withAddress: false` no viaja el domicilio (solo se corrigió quién recibe, el
 * teléfono o las notas): así no se vuelve a validar un domicilio que ya estaba.
 */
export function draftToShipmentUpdate(
  draft: DeliveryDraft,
  opts: { withAddress?: boolean } = {},
): UpdateShipmentInput {
  return {
    recipientName: draft.recipientName.trim(),
    recipientPhone: clean(draft.recipientPhone) ?? '',
    ...(opts.withAddress === false ? {} : addressOf(draft)),
    notes: clean(draft.notes) ?? '',
    noTicket: draft.noTicket === true,
  };
}

/**
 * El envío del servidor como borrador activo de la caja. Sirve para cualquier
 * distribuidor (un paquete, varias ventas), así que no depende del cliente
 * asignado; `customerId` solo recuerda con quién se confirmó. `joined` = la
 * caja se SUMÓ a un envío que ya existía (lo eligió en el buscador).
 */
export function shipmentToDraft(
  shipment: PosShipment,
  customerId: string,
  opts: { joined?: boolean } = {},
): DeliveryDraft {
  return {
    customerId,
    recipientName: shipment.recipientName,
    recipientPhone: shipment.recipientPhone ?? undefined,
    street: shipment.street ?? undefined,
    extNumber: shipment.extNumber ?? undefined,
    intNumber: shipment.intNumber ?? undefined,
    neighborhood: shipment.neighborhood ?? undefined,
    city: shipment.city ?? undefined,
    state: shipment.state ?? undefined,
    zipCode: shipment.zipCode ?? undefined,
    countryId: shipment.countryId ?? undefined,
    reference: shipment.reference ?? undefined,
    notes: shipment.notes ?? undefined,
    addressText: shipment.addressText,
    consolidated: true,
    shipmentKey: shipment.shipmentKey,
    shipmentId: shipment.id,
    shipmentFolio: shipment.folio,
    shipmentStatus: shipment.status,
    shipmentJoined: opts.joined === true,
    shipmentOpenedByName: shipment.openedByName || undefined,
    noTicket: shipment.noTicket,
    shipmentSales: liveSaleNumbers(shipment),
  };
}

/** El borrador con la venta recién cobrada sumada (sin repetir un folio). */
export function withShipmentSale(draft: DeliveryDraft, saleNumber: string): DeliveryDraft {
  const sales = draft.shipmentSales ?? [];
  return sales.includes(saleNumber)
    ? draft
    : { ...draft, shipmentSales: [...sales, saleNumber] };
}

/** Folio provisional de una venta guardada sin conexión (PROV-164-…). */
export function isProvisionalSaleNumber(saleNumber: string): boolean {
  return /^PROV-/i.test(saleNumber);
}

/** ¿El envío lleva una venta guardada sin conexión que todavía no llega al servidor? */
export function hasQueuedSale(draft: Pick<DeliveryDraft, 'shipmentSales'> | null | undefined): boolean {
  return (draft?.shipmentSales ?? []).some(isProvisionalSaleNumber);
}

/** Al sincronizarse la venta guardada, su folio provisional se cambia por el real. */
export function replaceShipmentSale(
  draft: DeliveryDraft,
  provisional: string,
  saleNumber: string,
): DeliveryDraft {
  const sales = draft.shipmentSales ?? [];
  if (!sales.includes(provisional)) return draft;
  const next = sales
    .map((n) => (n === provisional ? saleNumber : n))
    .filter((n, i, all) => all.indexOf(n) === i);
  return { ...draft, shipmentSales: next };
}

type ShipmentDraft = DeliveryDraft & {
  shipmentId: string;
  shipmentFolio: string;
  shipmentKey: string;
};

/** ¿El borrador es de un envío con folio (no una entrega suelta de las de antes)? */
export function isShipmentDraft(draft: DeliveryDraft | null | undefined): draft is ShipmentDraft {
  return !!draft?.shipmentId && !!draft.shipmentFolio && !!draft.shipmentKey;
}

/**
 * Qué hacer con un envío que la caja deja (cambia a mostrador, cierra el pedido, sale del
 * modo staff). Solo actúa sobre el envío que ESTA caja abrió: con ventas se termina para que
 * Almacén lo surta; vacío se descarta. Un envío al que la caja se sumó (lo abrió otra agente)
 * no se toca: lo termina quien lo abrió, o el servidor a los 30 minutos sin movimiento. Uno
 * que ya estaba terminado tampoco necesita nada.
 */
export function shipmentLeaveAction(
  draft: DeliveryDraft | null | undefined,
): 'close' | 'discard' | 'none' {
  if (!isShipmentDraft(draft)) return 'none';
  if (draft.shipmentJoined) return 'none';
  if (draft.shipmentStatus && draft.shipmentStatus !== 'open') return 'none';
  return (draft.shipmentSales?.length ?? 0) > 0 ? 'close' : 'discard';
}

export interface DeliveryPanelActions {
  /** Botón "Terminar envío" (el envío es de esta caja y ya tiene ventas). */
  canFinish: boolean;
  /** Botón X: quitar la entrega o el envío del carrito. */
  canRemove: boolean;
  /** Qué hace la X, dicho a quien la va a apretar. */
  removeTitle: string;
}

/** Qué botones ofrece el recuadro de la entrega en el carrito. */
export function deliveryPanelActions(
  draft: Pick<
    DeliveryDraft,
    'shipmentFolio' | 'shipmentJoined' | 'shipmentStatus' | 'shipmentSales'
  >,
): DeliveryPanelActions {
  if (!draft.shipmentFolio) {
    return { canFinish: false, canRemove: true, removeTitle: 'Quitar la entrega (venta de mostrador)' };
  }
  // Uno ya terminado (propio o ajeno) solo se suelta: no hay nada que terminar.
  if (draft.shipmentStatus === 'closed') {
    return {
      canFinish: false,
      canRemove: true,
      removeTitle: 'Dejar de agregar ventas a este envío (ya está terminado)',
    };
  }
  if (draft.shipmentJoined) {
    return {
      canFinish: false,
      canRemove: true,
      removeTitle: 'Dejar de agregar ventas a este envío (el envío sigue como está)',
    };
  }
  const sales = draft.shipmentSales?.length ?? 0;
  return {
    canFinish: sales > 0,
    canRemove: sales === 0,
    removeTitle: 'Quitar el envío (todavía no tiene ventas: se descarta)',
  };
}

/**
 * Qué pregunta hace la caja después de cobrar una venta de un envío:
 *   own         = lo abrió esta caja y sigue en captura: "No, terminar envío".
 *   joined_open = lo abrió otra agente y sigue en captura: "No, es todo de mi parte".
 *   closed      = ya estaba terminado (propio o ajeno): no hay nada que terminar.
 */
export type ShipmentAskKind = 'own' | 'joined_open' | 'closed';

export function shipmentAskKind(
  draft: Pick<DeliveryDraft, 'shipmentJoined' | 'shipmentStatus'>,
): ShipmentAskKind {
  if (draft.shipmentStatus === 'closed') return 'closed';
  return draft.shipmentJoined ? 'joined_open' : 'own';
}

/**
 * Para la confirmación de cerrar un pedido (pestaña): qué pasa con su entrega. null = el
 * pedido no lleva entrega.
 */
export function tabCloseDeliveryText(draft: DeliveryDraft | null | undefined): string | null {
  if (!draft) return null;
  if (!isShipmentDraft(draft)) return 'una entrega a domicilio confirmada, que se descarta';
  const action = shipmentLeaveAction(draft);
  if (action === 'close') {
    return `el envío ${draft.shipmentFolio} con ${salesText(draft.shipmentSales?.length ?? 0)} ya ${
      (draft.shipmentSales?.length ?? 0) === 1 ? 'cobrada' : 'cobradas'
    }, que se termina para que Almacén lo surta`;
  }
  if (action === 'discard') return `el envío ${draft.shipmentFolio} sin ventas, que se descarta`;
  return `el envío ${draft.shipmentFolio}, que sigue como está`;
}

/** Lo que se pregunta antes de cerrar un pedido (pestaña) que tiene productos o entrega. */
export function tabCloseQuestion(input: {
  units: number;
  customerName?: string | null;
  delivery: DeliveryDraft | null | undefined;
}): string {
  const who = input.customerName ? ` (${input.customerName})` : '';
  const deliveryText = tabCloseDeliveryText(input.delivery);
  const pieces =
    input.units > 0 ? `${input.units} ${input.units === 1 ? 'pieza' : 'piezas'} sin cobrar` : '';
  const what = [pieces, deliveryText].filter(Boolean).join(', y ');
  return `Este pedido${who} tiene ${what}. ¿Cerrar el pedido?`;
}

/**
 * ¿La caja debe seguir SIN envío con folio? Pasa si el servidor todavía no los tiene (la
 * ruta no existe: 404, o falta la migración 211: 400 con ese aviso) o si no pudo abrirlo
 * (sin permiso: 403; error del servidor: 5xx). En todos esos casos la venta sale como
 * entrega sencilla, igual que antes: confirmar un domicilio nunca queda bloqueado. Sin
 * respuesta del servidor (red caída) NO cuenta: se reintenta.
 */
export function isShipmentsUnavailable(err: unknown): boolean {
  if (!axios.isAxiosError(err) || !err.response) return false;
  const { status } = err.response;
  if (status === 404 || status === 403 || status >= 500) return true;
  return status === 400 && /migraci[oó]n 211/i.test(responseMessage(err));
}

/**
 * El motivo esperado de no tener envíos (servidor sin publicar o sin la migración) no se le
 * dice a la agente; uno inesperado (sin permiso, error del servidor) sí, para que avise.
 */
export function isShipmentsUnavailableUnexpected(err: unknown): boolean {
  if (!axios.isAxiosError(err) || !err.response) return false;
  const { status } = err.response;
  return status === 403 || status >= 500;
}

/** El servidor todavía no tiene los envíos con folio (sin publicar o sin la migración 211). */
export function isShipmentsNotInstalled(err: unknown): boolean {
  return isShipmentsUnavailable(err) && !isShipmentsUnavailableUnexpected(err);
}

function responseMessage(err: unknown): string {
  if (!axios.isAxiosError(err)) return '';
  const msg = (err.response?.data as { message?: unknown } | undefined)?.message;
  return Array.isArray(msg) ? msg.join(' ') : typeof msg === 'string' ? msg : '';
}

/**
 * ¿El servidor rechazó la venta porque su envío ya no recibe ventas? (Almacén ya lo tiene
 * listo o enviado, o el envío se descartó.) El mensaje del API empieza con el folio:
 * "Envío ENV-2026-000123: Almacén ya lo tiene listo para envío; abre un envío nuevo…".
 */
export function isShipmentRejectionMessage(message: string | null | undefined): boolean {
  return /^Envío ENV-\d{4}-\d+:/.test((message ?? '').trim());
}

/** Texto del botón de cobro según el tipo de venta. */
export function checkoutVerb(
  deliveryMode: boolean | undefined,
  delivery: Pick<DeliveryDraft, 'shipmentFolio' | 'consolidated'> | null | undefined,
): string {
  if (!deliveryMode) return 'Cobrar';
  if (delivery?.shipmentFolio) return 'Cobrar y agregar al envío';
  if (delivery?.consolidated) return 'Cobrar y sumar al envío';
  return 'Cobrar y enviar a domicilio';
}

/**
 * A dónde va, en corto, para el recuadro angosto del carrito: "León, Guanajuato · C.P. 37000".
 * Sin ciudad ni estado, el domicilio completo.
 */
export function deliveryPlaceText(
  d: Pick<DeliveryDraft, 'city' | 'state' | 'zipCode' | 'addressText'>,
): string {
  const where = [clean(d.city), clean(d.state)].filter(Boolean).join(', ');
  if (!where) return d.addressText;
  return clean(d.zipCode) ? `${where} · C.P. ${clean(d.zipCode)}` : where;
}

/**
 * Cuántas ventas lleva el envío, para el segundo renglón del recuadro (va aparte del lugar
 * para que nunca se corte). null en una entrega suelta.
 */
export function shipmentSalesCountText(
  d: Pick<DeliveryDraft, 'shipmentFolio' | 'shipmentSales'>,
): string | null {
  if (!d.shipmentFolio) return null;
  const sales = d.shipmentSales?.length ?? 0;
  return sales === 0 ? 'sin ventas aún' : salesText(sales);
}

/** Todo el detalle de la entrega, para verlo completo al pasar el cursor. */
export function deliveryPanelTooltip(
  d: Pick<
    DeliveryDraft,
    | 'recipientName'
    | 'recipientPhone'
    | 'addressText'
    | 'shipmentFolio'
    | 'shipmentSales'
    | 'shipmentOpenedByName'
    | 'shipmentJoined'
    | 'noTicket'
  >,
): string {
  const sales = d.shipmentSales ?? [];
  return [
    d.shipmentFolio ? `Envío ${d.shipmentFolio}` : 'Entrega a domicilio',
    `Recibe ${d.recipientName}${d.recipientPhone ? ` · ${d.recipientPhone}` : ''}`,
    d.addressText,
    d.noTicket ? 'Sin ticket y sin nota' : '',
    d.shipmentFolio ? (sales.length ? `Ventas: ${sales.join(', ')}` : 'Todavía sin ventas') : '',
    d.shipmentJoined && d.shipmentOpenedByName ? `Lo abrió ${d.shipmentOpenedByName}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** "ya terminado": el envío sigue recibiendo ventas, pero Almacén ya recibió el aviso. */
export function shipmentStateText(
  shipment: Pick<PosShipment, 'status' | 'stageLabel'>,
): string {
  if (shipment.status === 'open') return 'En captura';
  if (shipment.status === 'closed') return `Terminado · ${shipment.stageLabel.toLowerCase()}`;
  return 'Descartado';
}
