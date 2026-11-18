// types/deliveries.ts — Entregas a domicilio de ventas POS (API mig 161).
// Call Center (modo staff) confirma destinatario, teléfono y domicilio al
// cobrar; la entrega viaja dentro de POST /pos/sales (delivery) y Almacén la
// surte desde el admin. Aquí también viven los domicilios guardados del
// cliente (GET/POST/PATCH /customers/:id/addresses).

export type PosDeliveryStatus =
  | 'pending'
  | 'ready'
  | 'shipped'
  | 'delivered'
  | 'cancelled';

export const DELIVERY_STATUS_LABELS: Record<PosDeliveryStatus, string> = {
  pending: 'Pendiente de surtir',
  ready: 'Listo para envío',
  shipped: 'Enviado',
  delivered: 'Entregado',
  cancelled: 'Cancelado',
};

/** Lo que se manda dentro de CreateSaleInput.delivery (CreateSaleDeliveryDto). */
export interface CreateSaleDeliveryInput {
  recipientName: string;
  recipientPhone?: string;
  /** Dirección guardada del cliente a copiar (gana sobre los campos sueltos). */
  addressId?: string;
  street?: string;
  extNumber?: string;
  intNumber?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  countryId?: string;
  reference?: string;
  notes?: string;
  fulfillBranchId?: string;
  /** Envío consolidado (mig 162): clave que comparten las ventas de varios
   *  distribuidores que viajan juntas a un mismo domicilio. */
  shipmentKey?: string;
}

/** Borrador confirmado en el POS antes de cobrar (vive en PosScreen). */
export interface DeliveryDraft extends CreateSaleDeliveryInput {
  /** Cliente para el que se confirmó: si cambia el cliente, el borrador no aplica
   *  (salvo envío consolidado, que sirve para varios distribuidores). */
  customerId: string;
  /** Domicilio en una línea para mostrar en el carrito. */
  addressText: string;
  /** Un envío sirve para varios distribuidores (un paquete, varias ventas):
   *  el borrador no depende del cliente asignado. */
  consolidated?: boolean;
  /** Ventas ya cobradas ligadas a este envío (folios). */
  shipmentSales?: string[];
  /** ENVÍO con folio en el servidor (API mig 211): Call Center lo abre al
   *  confirmar a dónde va el pedido y cualquier caja le suma ventas. */
  shipmentId?: string;
  shipmentFolio?: string;
  shipmentStatus?: PosShipmentStatus;
  /** La caja se SUMÓ a un envío que ya existía (lo eligió en el buscador): no
   *  es suyo, así que nunca lo termina ni lo descarta sola. */
  shipmentJoined?: boolean;
  /** Quién abrió el envío (para decirlo cuando la caja se sumó a uno ajeno). */
  shipmentOpenedByName?: string;
  /** Enviar sin ticket y sin nota dentro del paquete. */
  noTicket?: boolean;
}

/** Estado del envío: en captura, terminado (Almacén lo surte) o descartado. */
export type PosShipmentStatus = 'open' | 'closed' | 'cancelled';

/** Una venta dentro del envío (ShipmentSaleDto del API). */
export interface PosShipmentSale {
  deliveryId: string;
  saleId: string;
  saleNumber: string;
  saleStatus: string;
  deliveryStatus: PosDeliveryStatus;
  customerNumber: string | null;
  customerName: string | null;
  total: number;
  units: number;
}

/** Envío a domicilio con folio (ShipmentDto del API, mig 211). */
export interface PosShipment {
  id: string;
  /** Clave que viaja en cada venta del envío (delivery.shipmentKey). */
  shipmentKey: string;
  /** ENV-2026-000123 */
  folio: string;
  status: PosShipmentStatus;
  statusLabel: string;
  stage: 'open' | 'to_pack' | 'ready' | 'shipped' | 'delivered' | 'cancelled';
  stageLabel: string;
  /** ¿Todavía se le puede sumar una venta? */
  canAddSales: boolean;
  fulfillBranchId: string;
  fulfillBranchCode: string;
  fulfillBranchName: string;
  recipientName: string;
  recipientPhone: string | null;
  street: string | null;
  extNumber: string | null;
  intNumber: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  countryId: string | null;
  reference: string | null;
  addressText: string;
  notes: string | null;
  noTicket: boolean;
  openedById: string;
  openedByName: string;
  openedAt: string;
  closedAt: string | null;
  closedHow: 'agent' | 'warehouse' | 'auto' | null;
  changedAfterCloseAt: string | null;
  /** Ventas vivas (sin las canceladas) y sus piezas. */
  salesCount: number;
  unitsTotal: number;
  sales: PosShipmentSale[];
}

/** POST /pos/shipments: abre el envío con su destino. */
export interface CreateShipmentInput {
  fulfillBranchId: string;
  recipientName: string;
  recipientPhone?: string;
  /** Dirección guardada a copiar, de cualquier distribuidor. */
  addressId?: string;
  street?: string;
  extNumber?: string;
  intNumber?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  countryId?: string;
  reference?: string;
  notes?: string;
  noTicket?: boolean;
}

/** PATCH /pos/shipments/:id: corrige el destino o las notas. */
export type UpdateShipmentInput = Partial<Omit<CreateShipmentInput, 'fulfillBranchId'>>;

/** Dirección guardada del cliente (AddressResponseDto del API). */
export interface CustomerAddress {
  id: string;
  customerId: string;
  type: string;
  alias: string | null;
  street: string | null;
  exteriorNumber: string | null;
  interiorNumber: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  countryId: string | null;
  phone: string | null;
  reference: string | null;
  isDefault: boolean;
  isActive: boolean;
}

/** Payload de POST/PATCH /customers/:id/addresses (CreateAddressDto). */
export interface CustomerAddressInput {
  alias?: string;
  street?: string;
  exteriorNumber?: string;
  interiorNumber?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  countryId?: string;
  reference?: string;
  isDefault?: boolean;
}

/** Datos de contacto del cliente (GET /customers/:id, recortado). */
export interface CustomerContact {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  countryId: string | null;
}

/** Resumen de la entrega ligada a una venta (viene dentro de Sale.delivery). */
export interface SaleDeliverySummary {
  id: string;
  status: PosDeliveryStatus;
  statusLabel: string;
  recipientName: string;
  recipientPhone: string | null;
  addressText: string;
  carrier: string | null;
  trackingNumber: string | null;
  requestedAt: string;
  /** Folio del envío en el que va la venta (API mig 211); null o ausente si es
   *  una entrega suelta o el servidor es anterior. */
  shipmentFolio?: string | null;
  /** open = el envío sigue en captura (Almacén aún no lo surte). */
  shipmentStatus?: PosShipmentStatus | null;
}

/** Fila de GET /pos/deliveries (DeliveryDto del API, recortado a lo que usa el POS). */
export interface PosDelivery {
  id: string;
  status: PosDeliveryStatus;
  statusLabel: string;
  saleId: string;
  saleNumber: string;
  saleStatus: string;
  saleCreatedAt: string;
  saleTotal: number;
  currencyCode: string;
  customerNumber: string | null;
  customerName: string | null;
  recipientName: string;
  recipientPhone: string | null;
  addressText: string;
  reference: string | null;
  notes: string | null;
  warehouseNotes: string | null;
  fulfillBranchCode: string;
  fulfillBranchName: string;
  carrier: string | null;
  trackingNumber: string | null;
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  readyAt: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  itemsCount: number;
  itemsUnits: number;
  /** Clave del envío; varias entregas con la misma = un solo paquete. */
  shipmentKey?: string;
  shipmentSize?: number;
  /** Envío con folio (API mig 211); null en entregas anteriores. */
  shipmentId?: string | null;
  shipmentFolio?: string | null;
  shipmentStatus?: PosShipmentStatus | null;
  shipmentNoTicket?: boolean;
  shipmentChangedAfterCloseAt?: string | null;
}

export interface PosDeliveryList {
  data: PosDelivery[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  counts: Record<PosDeliveryStatus, number>;
}
