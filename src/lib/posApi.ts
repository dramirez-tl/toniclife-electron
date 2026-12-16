// posApi.ts - Cliente HTTP del modulo POS contra toniclife-api.
// Portado de toniclife-next/src/services/pos.service.ts, adaptado al cliente
// `api` del Electron (Bearer = deviceToken de licencia).

import axios from 'axios';
import { CashierError } from '@/lib/apiError';
import { api } from './api';
import { parseMembershipOffersResponse } from '@/lib/membership';
import {
  parsePickupOrderDetail,
  parsePickupOrdersResponse,
} from '@/lib/pickupOrders';
import type {
  CreateSaleDeliveryInput,
  CreateShipmentInput,
  CustomerAddress,
  CustomerAddressInput,
  CustomerContact,
  PosDelivery,
  PosDeliveryList,
  PosShipment,
  UpdateShipmentInput,
} from '@/types/deliveries';
import type {
  PickupOrderDetail,
  PickupOrdersResponse,
  UpdatePickupOrderStatusBody,
} from '@/types/pickupOrders';
import type {
  CashRegister,
  KitComponent,
  PosKitAvailability,
  PosMembershipOffersResponse,
  PosSalesByProductResponse,
  Session,
  ActiveSession,
  OpenSessionInput,
  Sale,
  CreateSaleInput,
  CancelSaleInput,
  DailySalesSummary,
  ProcessPaymentInput,
  PaymentResult,
  QuickProduct,
  PosEventInfo,
  SaleEventTicket,
  GlobalDayProcess,
  GlobalEmitAccepted,
  TicketEmailResult,
  PosCustomer,
  CustomerPeriodStats,
  CreateCashMovementInput,
  CashMovement,
  CashBalance,
  KitEnrollmentRequest,
  KitEnrollmentResponse,
  PosRegisterDistributorRequest,
  PosRegisterPreferredRequest,
  SponsorLookup,
  PosCouponValidation,
  ActiveCountry,
  SatCatalogItem,
  FiscalData,
  CreateFiscalDataInput,
  IncomingTransfer,
  ReceiveTransferPayload,
  BranchInventoryMovementList,
  AttendanceLookupResponse,
  AttendanceIdentifyResponse,
  AttendanceEventResponse,
  GlobalDayStatusRow,
  GlobalPreview,
  InvoiceDetail,
  InvoiceEmailResult,
  InvoiceReceiverInput,
} from '@/types/pos';
import type { GlobalGate } from './globalGate';

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api/v1';

/**
 * Crear venta y cobrar esperan 60 s (el cliente general espera 20 s). El
 * servidor permite hasta 120 s; el 12-oct-2026 tres creaciones terminaron
 * entre 21 y 23 s (job del MLM a las 10:00 sobre la misma BD) y con 20 s el
 * POS se rendía justo antes de la respuesta, dejando ventas "pendientes".
 */
const SALE_WRITE_TIMEOUT_MS = 60_000;
// Origen sin /api/v1 — para resolver rutas de imagenes servidas como estaticos.
const API_ORIGIN = API_BASE.replace(/\/api\/v1\/?$/, '');

/** Resuelve una imageUrl que puede venir relativa desde el API. */
export function resolveImageUrl(url?: string): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_ORIGIN}${url.startsWith('/') ? '' : '/'}${url}`;
}

/**
 * Nombre completo de una persona: `fullName` del API si viene con texto; si
 * no, nombre + apellido paterno + apellido MATERNO con blancos colapsados
 * (misma regla que el API al guardar/imprimir: los dos apellidos siempre).
 */
export function composeFullName(
  fullName: unknown,
  firstName?: unknown,
  lastName?: unknown,
  mothersLastName?: unknown,
): string {
  const given = typeof fullName === 'string' ? fullName.trim() : '';
  if (given) return given.replace(/\s+/g, ' ');
  return [firstName, lastName, mothersLastName]
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
}

/** Kit o paquete que se ARMA al vender (descuenta componentes). */
export function isAssembledKit(p: {
  productType?: string;
  kitDeductsInventory?: boolean;
}): boolean {
  return (
    (p.productType === 'kit' || p.productType === 'pack') &&
    p.kitDeductsInventory === true
  );
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** `event` del catálogo (clave que es boleto de un evento); ausente en APIs viejas. */
function mapEventInfo(e: any): PosEventInfo | undefined {
  if (!e || typeof e !== 'object' || !e.id || !e.name) return undefined;
  return {
    id: String(e.id),
    code: String(e.code ?? ''),
    name: String(e.name),
    eventDate: String(e.eventDate ?? ''),
    startTime: e.startTime ?? null,
    status: String(e.status ?? 'active'),
    label: e.label ?? null,
    ticketsPerUnit: Number(e.ticketsPerUnit) > 0 ? Number(e.ticketsPerUnit) : 1,
    // Aforo (API fe63e80, 5-nov-2026): con soldOut el motivo del agotado es "aforo del evento lleno".
    capacity: e.capacity == null ? null : Number(e.capacity),
    ticketsIssued: Number(e.ticketsIssued) || 0,
    soldOut: e.soldOut === true,
  };
}

function mapApiProduct(p: any): QuickProduct {
  // `stock` viene del API con branchId: para un producto normal o un kit
  // PREARMADO es la pieza propia en la sucursal; para un kit/paquete que se
  // ARMA al vender (kitDeductsInventory=true) el API ya lo calcula como
  // "cuántos se pueden armar" = MIN(disponible del componente / cantidad por
  // kit) sobre los componentes activos, 0 si falta cualquiera
  // (products.service.ts, listado GET /products). Antes el POS lo tiraba
  // (`stock: isKit ? undefined : p.stock`) y el kit nunca se veía agotado.
  return {
    id: p.id,
    sku: p.code,
    name: p.name,
    slug: p.slug,
    imageUrl: resolveImageUrl(p.imageUrl),
    basePrice: parseFloat(p.price || '0'),
    categoryName: p.categoryName,
    description: p.description ?? undefined,
    shortName: p.shortName ?? undefined,
    stock: p.stock,
    kitDeductsInventory:
      typeof p.kitDeductsInventory === 'boolean'
        ? p.kitDeductsInventory
        : undefined,
    // Componente que limita el kit en la sucursal (el que falta cuando stock=0):
    // el POS lo muestra en el badge "Agotado" y en el aviso al cajero.
    limitingComponent:
      p.limitingComponent && typeof p.limitingComponent === 'object'
        ? {
            code: String(p.limitingComponent.code ?? ''),
            name: String(p.limitingComponent.name ?? ''),
            need: Number(p.limitingComponent.need ?? 0),
            available: Number(p.limitingComponent.available ?? 0),
          }
        : p.limitingComponent === null
          ? null
          : undefined,
    isActive: p.isActive,
    taxRate: p.taxRate != null ? Number(p.taxRate) : undefined,
    isIncludedInPrice: p.taxIncludedInPrice,
    points: p.pricePoints != null ? Number(p.pricePoints) : 0,
    businessVolume:
      p.priceBusinessValue != null ? Number(p.priceBusinessValue) : 0,
    productType: p.productType,
    kitPosition: p.kitPosition,
    isEnrollmentKit: p.isEnrollmentKit === true,
    event: mapEventInfo(p.event),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Filtro de caja del corte (mismo contrato que GET pos/sales/summary). */
export interface PosRegisterFilter {
  posLicenseId?: string;
  capturedVia?: 'terminal' | 'usuario';
}

/**
 * Cuerpo del alta de distribuidor desde el POS: la petición base más el
 * consentimiento de avisos y promociones por WhatsApp capturado en la casilla
 * del alta. Sin marcar la casilla el campo NO viaja: no es una negativa, queda
 * "sin respuesta" y el recorrido de preferencias podrá preguntárselo después.
 */
export type PosRegisterDistributorInput = PosRegisterDistributorRequest & {
  /** true = aceptó avisos y promociones por WhatsApp; el API lo guarda con fuente 'pos'. */
  whatsappMarketingOptIn?: boolean;
};

export type PosRegisterDistributorResult = KitEnrollmentResponse & {
  /**
   * true = el API todavía no conoce `whatsappMarketingOptIn` (400 del
   * ValidationPipe): el alta se repitió sin el campo y quedó bien, pero el
   * consentimiento de WhatsApp NO se guardó (capturarlo después en el admin).
   */
  whatsappConsentNotSaved?: boolean;
};

/**
 * 400 del ValidationPipe de NestJS cuyo mensaje menciona el campo (p. ej.
 * "property whatsappMarketingOptIn should not exist"). Ese rechazo ocurre
 * ANTES de ejecutar el alta, así que no se creó nada y se puede reintentar.
 */
function isBadRequestAbout(err: unknown, field: string): boolean {
  const e = err as {
    response?: { status?: number; data?: { message?: string | string[] } | string };
  };
  if (e?.response?.status !== 400) return false;
  const data = e.response.data;
  const m = typeof data === 'string' ? data : data?.message;
  const text = Array.isArray(m) ? m.join(' ') : typeof m === 'string' ? m : '';
  return text.includes(field);
}

/**
 * Descarga un .xlsx del API: bytes + nombre del Content-Disposition (o uno
 * estable). Con responseType 'arraybuffer' el cuerpo de un 4xx/5xx también
 * llega como bytes: se decodifica el JSON del API para que el toast muestre
 * su mensaje en español; un 404 = el servidor aún no tiene ese reporte.
 */
async function downloadXlsx(
  path: string,
  params: Record<string, string | undefined>,
  fallbackName: string,
): Promise<{ bytes: ArrayBuffer; filename: string }> {
  let res;
  try {
    res = await api.get<ArrayBuffer>(path, {
      params,
      responseType: 'arraybuffer',
      // El API arma el libro con exceljs: un rango de 31 días puede tardar.
      timeout: SALE_WRITE_TIMEOUT_MS,
    });
  } catch (err) {
    const e = err as { response?: { status?: number; data?: unknown } };
    const d = e?.response?.data;
    if (e?.response && (d instanceof ArrayBuffer || ArrayBuffer.isView(d))) {
      try {
        e.response.data = JSON.parse(
          new TextDecoder('utf-8').decode(d as ArrayBuffer | ArrayBufferView),
        );
      } catch {
        e.response.data = undefined;
      }
    }
    if (e?.response?.status === 404) {
      throw new CashierError(
        'El servidor aún no tiene este reporte; pide a Sistemas actualizar el API.',
      );
    }
    throw err;
  }
  const disposition = String(res.headers?.['content-disposition'] ?? '');
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const fromHeader = m?.[1] ? decodeURIComponent(m[1].trim()) : '';
  return { bytes: res.data, filename: fromHeader || fallbackName };
}

/** Sello de hora para nombres de respaldo: el archivo en temporales debe ser
 *  distinto en cada descarga (si Excel tiene abierto el anterior, main no lo
 *  puede sobrescribir y abriría el viejo). */
function xlsxStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

class PosApi {
  // --------------------------------------------------------------------------
  // PRODUCTOS
  // --------------------------------------------------------------------------

  /** Catalogo completo para el POS (productos activos disponibles en POS). */
  async getCatalog(
    branchId: string,
    priceTypeId?: string,
    countryId?: string,
  ): Promise<QuickProduct[]> {
    const { data } = await api.get('/products', {
      params: {
        isActive: true,
        availableInPos: true,
        limit: 500,
        branchId,
        ...(priceTypeId && { priceTypeId }),
        ...(countryId && { countryId }),
      },
    });
    return (data.data ?? []).map(mapApiProduct);
  }

  /** Busqueda rapida por nombre. */
  async searchProducts(
    query: string,
    branchId: string,
    priceTypeId?: string,
    countryId?: string,
  ): Promise<QuickProduct[]> {
    const { data } = await api.get('/products', {
      params: {
        search: query || undefined,
        isActive: true,
        availableInPos: true,
        limit: 20,
        branchId,
        ...(priceTypeId && { priceTypeId }),
        ...(countryId && { countryId }),
      },
    });
    return (data.data ?? []).map(mapApiProduct);
  }

  /** Busqueda por SKU/codigo exacto (lector de codigo de barras). */
  async getProductBySku(
    sku: string,
    branchId?: string,
    priceTypeId?: string,
    countryId?: string,
  ): Promise<QuickProduct | null> {
    try {
      const params: Record<string, string> = {};
      if (branchId) params.branchId = branchId;
      if (priceTypeId) params.priceTypeId = priceTypeId;
      if (countryId) params.countryId = countryId;
      const { data } = await api.get(`/products/code/${encodeURIComponent(sku)}`, {
        params: Object.keys(params).length ? params : undefined,
      });
      if (!data || data.availableInPos === false) return null;
      const product = mapApiProduct(data);
      // GET /products/code/:sku reporta SOLO la fila propia de stock_levels
      // (no calcula armables como el listado). Para un kit que se arma esa
      // cifra es la existencia fantasma/sembrada, no la real: se descarta y
      // el grid la toma del catálogo ya cargado (que sí trae armables).
      if (isAssembledKit(product)) product.stock = undefined;
      return product;
    } catch {
      return null;
    }
  }

  /**
   * Resuelve precios para un lote de productos segun tipo de precio.
   * Sin priceTypeId el backend usa el precio público. branchId resuelve el país
   * (mismo criterio que el catálogo), garantizando que carrito y grid coincidan.
   */
  async resolveProductPrices(
    productIds: string[],
    priceTypeId?: string,
    branchId?: string,
    countryId?: string,
  ): Promise<
    Array<{
      productId: string;
      price: number;
      points: number;
      businessValue: number;
    }>
  > {
    const { data } = await api.post('/products/resolve-prices', {
      productIds,
      ...(priceTypeId && { priceTypeId }),
      ...(branchId && { branchId }),
      ...(countryId && { countryId }),
    });
    return data;
  }

  // --------------------------------------------------------------------------
  // CLIENTES
  // --------------------------------------------------------------------------

  /* eslint-disable @typescript-eslint/no-explicit-any */
  private mapCustomer(c: any): PosCustomer {
    // El API (CustomerResponseDto) expone el apellido materno como
    // `lastNameMother`; antes se leía `mothersLastName` (clave inexistente) y
    // el nombre que se guardaba en la venta e imprimía en el ticket salía con
    // UN solo apellido. Se prefiere `fullName` cuando el API ya lo manda.
    const mothersLastName =
      c.lastNameMother ?? c.mothersLastName ?? c.mothers_last_name ?? undefined;
    const firstName = c.firstName ?? c.first_name ?? '';
    const lastName = c.lastName ?? c.last_name ?? '';
    const sponsor = c.sponsor;
    return {
      id: c.id,
      customerNumber: c.customerNumber ?? c.customer_number,
      firstName,
      lastName,
      mothersLastName,
      fullName: composeFullName(
        c.fullName ?? c.full_name,
        firstName,
        lastName,
        mothersLastName,
      ),
      email: c.email,
      rfc: c.rfc,
      priceTypeId: c.priceTypeId ?? c.price_type_id,
      status: c.status,
      sponsorName: sponsor
        ? composeFullName(
            sponsor.fullName,
            sponsor.firstName,
            sponsor.lastName,
            sponsor.lastNameMother ?? sponsor.mothersLastName,
          ) || undefined
        : undefined,
      sponsorNumber: sponsor?.customerNumber,
    };
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */

  /** Busqueda de clientes/distribuidores por nombre o numero (parcial). */
  async searchCustomers(query: string, limit = 12): Promise<PosCustomer[]> {
    const { data } = await api.get('/customers', {
      params: { search: query, limit, status: 'active' },
    });
    return (data.data ?? []).map((c: unknown) => this.mapCustomer(c));
  }

  /** Busqueda EXACTA por numero de distribuidor (customer_number).
   *  SIN filtro de status a proposito: si el cliente existe pero esta
   *  inactivo, el POS lo muestra con aviso (explica el "no aparece" de la
   *  busqueda general, que solo lista activos) — la seleccion se bloquea en
   *  la UI. toUpperCase: los numeros con letras (codigos hex de respaldo) se
   *  guardan en mayusculas. */
  async searchCustomerByNumber(customerNumber: string, limit = 5): Promise<PosCustomer[]> {
    const { data } = await api.get('/customers', {
      params: { customerNumber: customerNumber.trim().toUpperCase(), limit },
    });
    return (data.data ?? []).map((c: unknown) => this.mapCustomer(c));
  }

  /** Progreso de puntos del distribuidor en el periodo activo. */
  async getCustomerPeriodStats(
    customerId: string,
  ): Promise<CustomerPeriodStats> {
    const { data } = await api.get(`/customers/${customerId}/period-stats`);
    return data;
  }

  // --------------------------------------------------------------------------
  // CAJAS / SESIONES
  // --------------------------------------------------------------------------

  async getAvailableRegisters(branchId?: string): Promise<CashRegister[]> {
    const { data } = await api.get('/pos/registers/available', {
      params: branchId ? { branchId } : undefined,
    });
    return data;
  }

  async getActiveSession(branchId?: string): Promise<ActiveSession | null> {
    const { data } = await api.get('/pos/sessions/active', {
      params: branchId ? { branchId } : undefined,
    });
    return data;
  }

  async openSession(input: OpenSessionInput): Promise<Session> {
    const { data } = await api.post('/pos/sessions/open', input);
    return data;
  }

  // --------------------------------------------------------------------------
  // VENTAS
  // --------------------------------------------------------------------------

  /**
   * `seasonalEngine` = nivel del motor de promociones de temporada con el que
   * ESTA caja calculó la venta (lib/seasonalPromotions.SEASONAL_ENGINE_LEVEL al
   * cobrar; el guardado con la venta al sincronizar la cola local). El servidor
   * valúa la venta con esas mismas reglas: su total y el de la caja deben
   * coincidir al centavo o rechaza el pago. Viaja en la QUERY a propósito: un
   * API anterior la ignora (una cabecera nueva la frenaría su CORS y un campo
   * nuevo en el cuerpo, su validación). Sin nivel no se manda nada: es una
   * venta que un POS anterior dejó en la cola y el servidor la valúa con las
   * reglas de antes, que son con las que se cobró.
   */
  async createSale(
    input: CreateSaleInput,
    seasonalEngine?: number | null,
  ): Promise<Sale> {
    const { data } = await api.post('/pos/sales', input, {
      timeout: SALE_WRITE_TIMEOUT_MS,
      ...(seasonalEngine != null ? { params: { seasonalEngine } } : {}),
    });
    return data;
  }

  async processPayment(input: ProcessPaymentInput): Promise<PaymentResult> {
    const { data } = await api.post('/pos/sales/pay', input, {
      timeout: SALE_WRITE_TIMEOUT_MS,
    });
    return data;
  }

  /** Ventas de la sucursal en un rango de días LOCALES (fromDate..toDate,
   *  YYYY-MM-DD). posLicenseId filtra por terminal ("caja") y capturedVia por
   *  canal; limit ≤ 5000 (lo acepta el API). */
  async getSales(params: {
    branchId?: string;
    sessionId?: string;
    /** Compras de un distribuidor (cualquier sucursal). */
    customerId?: string;
    fromDate?: string;
    toDate?: string;
    posLicenseId?: string;
    capturedVia?: 'terminal' | 'usuario';
    page?: number;
    limit?: number;
  }): Promise<{ data: Sale[]; total: number }> {
    const { data } = await api.get('/pos/sales', { params });
    return data;
  }

  async getSaleById(id: string): Promise<Sale> {
    const { data } = await api.get(`/pos/sales/${id}`);
    return data;
  }

  // --------------------------------------------------------------------------
  // ENTREGAS A DOMICILIO (mig 161) + domicilios del cliente
  // --------------------------------------------------------------------------

  /** Entregas que surte la sucursal o las capturadas por el usuario (mine). */
  async getDeliveries(params: {
    branchId?: string;
    status?: string;
    mine?: boolean;
    fromDate?: string;
    toDate?: string;
    search?: string;
    limit?: number;
  }): Promise<PosDeliveryList> {
    const { data } = await api.get<PosDeliveryList>('/pos/deliveries', {
      params: {
        ...params,
        ...(params.mine ? { mine: '1' } : { mine: undefined }),
      },
    });
    return data;
  }

  /** Agrega la entrega a domicilio a una venta YA cobrada (capturada sin ella).
   *  Solo ventas completadas de los últimos 7 días sin entrega previa. */
  async addSaleDelivery(
    saleId: string,
    input: CreateSaleDeliveryInput,
  ): Promise<PosDelivery> {
    const { data } = await api.post<PosDelivery>(
      `/pos/deliveries/for-sale/${saleId}`,
      input,
    );
    return data;
  }

  // --------------------------------------------------------------------------
  // ENVÍOS con folio (API mig 211): un paquete, un destino, una o varias ventas
  // --------------------------------------------------------------------------

  /** Envíos a los que todavía se les puede sumar una venta: los que están en
   *  captura y los terminados hace poco que Almacén no ha surtido. */
  async getShipments(params: {
    branchId: string;
    scope?: 'addable' | 'open';
    mine?: boolean;
    search?: string;
  }): Promise<PosShipment[]> {
    const { data } = await api.get<{ data: PosShipment[] }>('/pos/shipments', {
      params: {
        branchId: params.branchId,
        scope: params.scope,
        ...(params.mine ? { mine: '1' } : {}),
        ...(params.search?.trim() ? { search: params.search.trim() } : {}),
      },
    });
    return Array.isArray(data?.data) ? data.data : [];
  }

  /** Abre el envío con su destino (nace en captura y sin ventas). */
  async createShipment(input: CreateShipmentInput): Promise<PosShipment> {
    const { data } = await api.post<PosShipment>('/pos/shipments', input);
    return data;
  }

  async getShipment(id: string): Promise<PosShipment> {
    const { data } = await api.get<PosShipment>(`/pos/shipments/${id}`);
    return data;
  }

  /** Corrige quién recibe, el domicilio o las notas; baja a sus ventas pendientes. */
  async updateShipment(id: string, input: UpdateShipmentInput): Promise<PosShipment> {
    const { data } = await api.patch<PosShipment>(`/pos/shipments/${id}`, input);
    return data;
  }

  /** Termina la captura: Almacén ya lo puede surtir (un solo aviso por envío). */
  async closeShipment(id: string): Promise<PosShipment> {
    const { data } = await api.post<PosShipment>(`/pos/shipments/${id}/close`, {});
    return data;
  }

  /** Descarta un envío en captura que no tiene ventas. */
  async discardShipment(id: string): Promise<PosShipment> {
    const { data } = await api.post<PosShipment>(`/pos/shipments/${id}/discard`, {});
    return data;
  }

  /** Contacto del cliente para confirmar la entrega (nombre, teléfono, país). */
  async getCustomerContact(customerId: string): Promise<CustomerContact> {
    const { data } = await api.get(`/customers/${customerId}`);
    return {
      id: data.id,
      fullName: composeFullName(
        data.fullName,
        data.firstName ?? '',
        data.lastName ?? '',
        data.lastNameMother ?? data.mothersLastName ?? undefined,
      ),
      phone: data.phone ?? null,
      email: data.email ?? null,
      countryId: data.countryId ?? data.country?.id ?? null,
    };
  }

  async getCustomerAddresses(customerId: string): Promise<CustomerAddress[]> {
    const { data } = await api.get<CustomerAddress[]>(
      `/customers/${customerId}/addresses`,
    );
    return Array.isArray(data) ? data.filter((a) => a.isActive !== false) : [];
  }

  async createCustomerAddress(
    customerId: string,
    input: CustomerAddressInput,
  ): Promise<CustomerAddress> {
    const { data } = await api.post<CustomerAddress>(
      `/customers/${customerId}/addresses`,
      input,
    );
    return data;
  }

  async updateCustomerAddress(
    customerId: string,
    addressId: string,
    input: CustomerAddressInput,
  ): Promise<CustomerAddress> {
    const { data } = await api.patch<CustomerAddress>(
      `/customers/${customerId}/addresses/${addressId}`,
      input,
    );
    return data;
  }

  // --------------------------------------------------------------------------
  // PEDIDOS EN LÍNEA — RECOGER EN SUCURSAL (/pos/pickup-orders, 11-nov-2026)
  // --------------------------------------------------------------------------
  // La terminal se identifica por su licencia y solo ve y mueve lo de SU
  // sucursal; `branchId` viaja solo en MODO STAFF (JWT de usuario).

  /**
   * Pedidos de la tienda en línea que se recogen en la sucursal: por surtir,
   * listos, entregados/cancelados de los últimos 7 días y los que siguen sin
   * pagar. null = la sección no está disponible: el API es anterior a este
   * cambio (404) o la cuenta no tiene acceso (403); el POS la oculta sin
   * avisos. Cualquier otro error sube tal cual.
   */
  async getPickupOrders(branchId?: string): Promise<PickupOrdersResponse | null> {
    try {
      const { data } = await api.get('/pos/pickup-orders', {
        params: branchId ? { branchId } : undefined,
      });
      return parsePickupOrdersResponse(data);
    } catch (err) {
      const status = axios.isAxiosError(err) ? err.response?.status : undefined;
      if (status === 404 || status === 403) return null;
      throw err;
    }
  }

  /** Detalle de un pedido para recoger: la fila más sus renglones (y las
   *  piezas de los kits/paquetes/promos). */
  async getPickupOrder(id: string, branchId?: string): Promise<PickupOrderDetail> {
    const { data } = await api.get(`/pos/pickup-orders/${id}`, {
      params: branchId ? { branchId } : undefined,
    });
    const detail = parsePickupOrderDetail(data);
    // El id es el de la ruta: se usa para las acciones y el palomeo.
    return detail.id ? detail : { ...detail, id };
  }

  /**
   * Mueve un pedido para recoger: ready = surtido y apartado (el API avisa al
   * comprador), delivered = entregado (`receivedByName` obligatorio; salen
   * las existencias), pending = regresarlo a por surtir (solo desde ready).
   * Espera 60 s como el cobro: entregar mueve existencias y, si el POS se
   * rinde antes de la respuesta, el cajero no sabría si quedó entregado.
   */
  async updatePickupOrderStatus(
    id: string,
    body: UpdatePickupOrderStatusBody,
    branchId?: string,
  ): Promise<PickupOrderDetail> {
    const { data } = await api.patch(`/pos/pickup-orders/${id}/status`, body, {
      params: branchId ? { branchId } : undefined,
      timeout: SALE_WRITE_TIMEOUT_MS,
    });
    // El contrato responde el detalle. Si no viniera, el cambio YA se guardó:
    // se pide el detalle aparte en vez de reportar un error que no ocurrió.
    if (data && typeof data === 'object' && !Array.isArray(data) && data.id) {
      return parsePickupOrderDetail(data);
    }
    return this.getPickupOrder(id, branchId);
  }

  /** Boletos de evento emitidos por la venta (el API los emite al cobrar). */
  async getSaleTickets(saleId: string): Promise<SaleEventTicket[]> {
    const { data } = await api.get<SaleEventTicket[]>(
      `/pos/sales/${saleId}/tickets`,
    );
    return Array.isArray(data) ? data : [];
  }

  /** (Re)envía por correo los boletos de la venta; sin `to` usa el del
   *  asistente/cliente. */
  async sendSaleTicketsEmail(
    saleId: string,
    to?: string,
  ): Promise<TicketEmailResult> {
    const { data } = await api.post<TicketEmailResult>(
      `/pos/sales/${saleId}/tickets/email`,
      to ? { to } : {},
    );
    return data;
  }

  async cancelSale(saleId: string, input: CancelSaleInput): Promise<Sale> {
    const { data } = await api.patch(`/pos/sales/${saleId}/cancel`, input);
    return data;
  }

  /** Resumen del corte de un rango de días LOCALES (from..to) con filtro
   *  opcional por caja. `date=to` viaja por compatibilidad: el API viejo (solo
   *  `date`) ignora el resto y responde ese único día sin `fromDate`. */
  async getDailySummary(
    branchId: string,
    params: {
      from: string;
      to: string;
      posLicenseId?: string;
      capturedVia?: 'terminal' | 'usuario';
    },
  ): Promise<DailySalesSummary> {
    const { data } = await api.get(`/pos/sales/summary/${branchId}`, {
      params: {
        date: params.to,
        fromDate: params.from,
        toDate: params.to,
        ...(params.posLicenseId ? { posLicenseId: params.posLicenseId } : {}),
        ...(params.capturedVia ? { capturedVia: params.capturedVia } : {}),
      },
    });
    return data;
  }

  async stampSale(
    saleId: string,
    invoicePaymentMethod: 'PUE' | 'PPD' = 'PUE',
    /** Solo «a otro nombre»: receptor de esta factura (la ficha no se toca). */
    receiver?: InvoiceReceiverInput,
  ): Promise<Sale> {
    const { data } = await api.post(`/pos/sales/${saleId}/stamp`, {
      paymentMethod: invoicePaymentMethod,
      ...(receiver ? { receiver } : {}),
    });
    return data;
  }

  /** PDF de la factura nominativa de la venta (GET /pos/sales/:id/invoice-pdf,
   *  mismo alcance por sucursal que el timbrado). Bytes crudos: el renderer no
   *  puede abrir archivos, los pasa al main por IPC (invoice:openPdf). El
   *  nombre sale del Content-Disposition del API; si no viene, uno estable
   *  por folio de venta. */
  async getInvoicePdf(
    saleId: string,
    saleNumber?: string,
  ): Promise<{ bytes: ArrayBuffer; filename: string }> {
    let res;
    try {
      res = await api.get<ArrayBuffer>(`/pos/sales/${saleId}/invoice-pdf`, {
        responseType: 'arraybuffer',
        // El PAC puede tardar si el archivo no está en el bucket (fallback).
        timeout: SALE_WRITE_TIMEOUT_MS,
      });
    } catch (err) {
      // Con responseType 'arraybuffer' axios también entrega el cuerpo de un
      // 4xx/5xx como bytes; se decodifica el JSON del API para que el toast
      // muestre su mensaje en español y no "Error del servidor (HTTP n)".
      const e = err as { response?: { data?: unknown } };
      const d = e?.response?.data;
      if (e?.response && (d instanceof ArrayBuffer || ArrayBuffer.isView(d))) {
        try {
          e.response.data = JSON.parse(
            new TextDecoder('utf-8').decode(d as ArrayBuffer | ArrayBufferView),
          );
        } catch {
          e.response.data = undefined;
        }
      }
      throw err;
    }
    const disposition = String(res.headers?.['content-disposition'] ?? '');
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
    const fromHeader = m?.[1] ? decodeURIComponent(m[1].trim()) : '';
    return {
      bytes: res.data,
      filename:
        fromHeader || `factura-${saleNumber ?? saleId}.pdf`,
    };
  }

  /** Reenvía la factura de la venta por correo (POST /pos/sales/:id/invoice-email).
   *  Sin `to`, el API usa el correo fiscal/de contacto guardado del cliente. */
  async sendInvoiceEmail(
    saleId: string,
    to?: string[],
  ): Promise<InvoiceEmailResult> {
    const recipients = (to ?? []).map((s) => s.trim()).filter(Boolean);
    const { data } = await api.post(
      `/pos/sales/${saleId}/invoice-email`,
      recipients.length ? { to: recipients } : {},
      { timeout: SALE_WRITE_TIMEOUT_MS },
    );
    return data;
  }

  // --------------------------------------------------------------------------
  // CUPONES
  // --------------------------------------------------------------------------

  /** Valida un cupón para la venta en curso. El API resuelve la sucursal por
   *  el device token; branchId viaja solo como fallback (pruebas web). El
   *  subtotal es la BASE del descuento: subtotal + impuestos (lo que paga el
   *  cliente), y el API recalcula/verifica al crear la venta. */
  async validateCoupon(input: {
    code: string;
    subtotal: number;
    customerId?: string;
    branchId?: string;
  }): Promise<PosCouponValidation> {
    const { data } = await api.post('/pos/coupons/validate', input);
    return data;
  }

  // --------------------------------------------------------------------------
  // CAMPAÑAS DE MEMBRESÍA (mig 168)
  // --------------------------------------------------------------------------

  /**
   * Campañas de membresía ("compra N puntos en producto y tu membresía es
   * gratis") que HOY aplican al distribuidor en la sucursal (GET
   * /pos/membership-campaigns/offers): ya filtradas por público (nuevo
   * pendiente sin kit o básico que sube) y no usadas, ordenadas por
   * minPoints. La terminal se identifica por su licencia; en modo staff (JWT
   * de usuario) el API exige `branchId`. Un API sin la ruta (404: producción
   * antes de la mig 168) responde `{ offers: [], customer: null }` sin
   * error, para que el POS opere igual que hoy: sin banner y sin aviso.
   */
  async getMembershipOffers(
    customerId: string,
    branchId?: string,
  ): Promise<PosMembershipOffersResponse> {
    try {
      const { data } = await api.get('/pos/membership-campaigns/offers', {
        params: { customerId, ...(branchId ? { branchId } : {}) },
      });
      return parseMembershipOffersResponse(data, resolveImageUrl);
    } catch (err) {
      // 404 = API anterior sin la ruta: sin campañas, sin ruido.
      if (axios.isAxiosError(err) && err.response?.status === 404) {
        return { offers: [], customer: null };
      }
      throw err;
    }
  }

  /**
   * Campañas de membresía ENCENDIDAS en la sucursal (GET
   * /pos/membership-campaigns), sin cliente: alimentan la búsqueda por
   * código en el catálogo, el botón "Membresías" y la bolsa del carrito. Si
   * la sucursal no tiene ninguna habilitada (o el API no trae la ruta) la
   * lista viene vacía y el POS no muestra nada.
   */
  async getMembershipActive(
    branchId?: string,
  ): Promise<PosMembershipOffersResponse> {
    try {
      const { data } = await api.get('/pos/membership-campaigns', {
        params: branchId ? { branchId } : {},
      });
      return parseMembershipOffersResponse(data, resolveImageUrl);
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 404) {
        return { offers: [], customer: null };
      }
      throw err;
    }
  }

  // --------------------------------------------------------------------------
  // MOVIMIENTOS DE CAJA
  // --------------------------------------------------------------------------

  async createMovement(
    input: CreateCashMovementInput,
  ): Promise<CashMovement> {
    const { data } = await api.post('/pos/movements', input);
    return data;
  }

  async getMovements(sessionId: string): Promise<CashMovement[]> {
    const { data } = await api.get('/pos/movements', {
      params: { sessionId, limit: 100 },
    });
    return data.data ?? [];
  }

  async getBalance(sessionId: string): Promise<CashBalance> {
    const { data } = await api.get(`/pos/movements/balance/${sessionId}`);
    return data;
  }

  // --------------------------------------------------------------------------
  // KIT DE INSCRIPCION
  // --------------------------------------------------------------------------

  async enrollKit(
    input: KitEnrollmentRequest,
  ): Promise<KitEnrollmentResponse> {
    const { data } = await api.post('/customers/kit-enrollment', input);
    return data;
  }

  /** Países activos del catálogo (endpoint público) para el selector de país. */
  async getActiveCountries(): Promise<ActiveCountry[]> {
    const { data } = await api.get('/config/countries/active');
    return data;
  }

  /** Componentes (BoM) de un kit/paquete/promo — para imprimir el CONTENIDO
   *  en el ticket (la sucursal arma el kit con esa lista al entregarlo).
   *  Resolución por país (misma regla que el API al vender): si el producto
   *  tiene renglones del país de la sucursal se usan SOLO esos; si no, los
   *  globales. Endpoint público GET /products/:id/components. */
  async getKitComponents(
    productId: string,
    branchCountryId?: string,
  ): Promise<KitComponent[]> {
    const { data } = await api.get(`/products/${productId}/components`);
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const rows = ((data ?? []) as any[]).filter(
      (c) => c.isActive !== false && c.componentProductId,
    );
    const ofCountry = branchCountryId
      ? rows.filter((c) => c.countryId === branchCountryId)
      : [];
    const chosen = ofCountry.length > 0 ? ofCountry : rows.filter((c) => !c.countryId);
    return chosen.map((c, i) => ({
      componentProductId: String(c.componentProductId),
      code: c.componentProductCode != null ? String(c.componentProductCode) : null,
      name: String(c.componentProductName ?? c.componentProductCode ?? 'Componente'),
      quantity: Number(c.quantity) || 1,
      sortOrder: Number(c.sortOrder ?? i) || i,
    }));
    /* eslint-enable @typescript-eslint/no-explicit-any */
  }

  /**
   * Contenido de un kit/paquete/promo YA resuelto por el API para la sucursal
   * (GET /pos/products/:id/components): renglones del país de la sucursal si
   * existen, si no los globales. La terminal se identifica sola por su
   * licencia; en modo staff (JWT de usuario) el API exige `branchId`.
   * Devuelve null si el API aún no tiene la ruta (404) para que el llamador
   * caiga al endpoint público viejo.
   */
  async getPosProductComponents(
    productId: string,
    branchId?: string,
  ): Promise<KitComponent[] | null> {
    try {
      const { data } = await api.get(`/pos/products/${productId}/components`, {
        params: branchId ? { branchId } : undefined,
      });
      /* eslint-disable @typescript-eslint/no-explicit-any */
      return ((data ?? []) as any[])
        .map((c, i) => ({
          componentProductId: String(c.componentProductId ?? ''),
          code: c.code != null ? String(c.code) : null,
          name: String(c.name ?? c.code ?? 'Componente'),
          quantity: Number(c.quantity) || 1,
          sortOrder: Number(c.sortOrder ?? i) || i,
        }))
        .sort((a, b) => a.sortOrder - b.sortOrder);
      /* eslint-enable @typescript-eslint/no-explicit-any */
    } catch (err) {
      // 404 = API anterior sin la ruta (o producto inexistente): el llamador
      // decide el fallback. Cualquier otro error sube tal cual.
      if (axios.isAxiosError(err) && err.response?.status === 404) return null;
      throw err;
    }
  }

  /**
   * Desglose de un kit/paquete en la sucursal (GET /pos/kits/:id/availability):
   * cada componente con lo que pide, lo que hay y lo que FALTA. La terminal se
   * identifica por su licencia; en modo staff el API exige `branchId`. null si
   * el API no tiene la ruta (404): el POS se queda con el componente limitante.
   */
  async getKitAvailability(
    productId: string,
    branchId?: string,
  ): Promise<PosKitAvailability | null> {
    try {
      const { data } = await api.get(`/pos/kits/${productId}/availability`, {
        params: branchId ? { branchId } : undefined,
      });
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const d = data as any;
      if (!d || !Array.isArray(d.components)) return null;
      return {
        productId: String(d.productId ?? productId),
        code: String(d.code ?? ''),
        branchId: String(d.branchId ?? branchId ?? ''),
        sellable: Number(d.sellable ?? 0),
        stockMode: d.stockMode === 'prebuilt' ? 'prebuilt' : 'assemble_on_sale',
        reason:
          d.reason === 'recipe_empty' || d.reason === 'component_inactive'
            ? d.reason
            : null,
        components: (d.components as any[]).map((c) => ({
          code: String(c.code ?? ''),
          name: String(c.name ?? c.code ?? 'Componente'),
          perKit: Number(c.perKit ?? 0),
          available: Number(c.available ?? 0),
          missing: Number(c.missing ?? 0),
        })),
      };
      /* eslint-enable @typescript-eslint/no-explicit-any */
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 404) return null;
      throw err;
    }
  }

  /**
   * Ventas por producto con folio de la sucursal (GET /pos/reports/
   * sales-by-product): cada producto vendido con la venta a la que pertenece,
   * para resurtir "lo mismo que vendí" (CEDEAS). La terminal se identifica por
   * su licencia; en modo staff se manda `branchId`. null si el API aún no
   * tiene la ruta (404).
   */
  async getSalesByProduct(
    branchId: string,
    startDate: string,
    endDate: string,
    search?: string,
  ): Promise<PosSalesByProductResponse | null> {
    try {
      const { data } = await api.get<PosSalesByProductResponse>(
        '/pos/reports/sales-by-product',
        {
          params: {
            startDate,
            endDate,
            branchId,
            ...(search ? { search } : {}),
          },
        },
      );
      return data;
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 404) return null;
      throw err;
    }
  }

  /** Excel VENTAS_POR_PRODUCTO de la sucursal (bytes + nombre del archivo). */
  async getSalesByProductXlsx(
    branchId: string,
    startDate: string,
    endDate: string,
    search?: string,
  ): Promise<{ bytes: ArrayBuffer; filename: string }> {
    const res = await api.get<ArrayBuffer>('/pos/reports/sales-by-product/xlsx', {
      params: { startDate, endDate, branchId, ...(search ? { search } : {}) },
      responseType: 'arraybuffer',
    });
    const disposition = String(res.headers?.['content-disposition'] ?? '');
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
    const fromHeader = m?.[1] ? decodeURIComponent(m[1].trim()) : '';
    return {
      bytes: res.data,
      filename:
        fromHeader ||
        `VENTAS_POR_PRODUCTO_${startDate.replaceAll('-', '')}_${endDate.replaceAll('-', '')}.xlsx`,
    };
  }

  /** Excel del corte en el formato del sistema anterior
   *  (REPORTE_CORTE_CAJA_SUCURSAL), de la sucursal de la terminal; con filtro
   *  de caja el corte es de esa caja. Sustituye al CSV del corte. */
  async getCashCutLegacyXlsx(
    branchId: string,
    startDate: string,
    endDate: string,
    filter: PosRegisterFilter = {},
  ): Promise<{ bytes: ArrayBuffer; filename: string }> {
    return downloadXlsx(
      '/pos/reports/cash-cut/legacy-xlsx',
      { startDate, endDate, branchId, ...filter },
      `REPORTE_CORTE_CAJA_SUCURSAL_${xlsxStamp()}.xlsx`,
    );
  }

  /** PDF del corte en el formato del sistema anterior (carta, una hoja
   *  mientras quepa) para imprimirlo y archivarlo (Contabilidad, 3-nov-2026). */
  async getCashCutLegacyPdf(
    branchId: string,
    startDate: string,
    endDate: string,
    filter: PosRegisterFilter = {},
  ): Promise<{ bytes: ArrayBuffer; filename: string }> {
    return downloadXlsx(
      '/pos/reports/cash-cut/legacy-pdf',
      { startDate, endDate, branchId, ...filter },
      `REPORTE_CORTE_CAJA_SUCURSAL_${xlsxStamp()}.pdf`,
    );
  }

  /** Excel TICKETS_POR_PRODUCTO: una fila por partida de cada ticket del
   *  corte (ID venta, cliente, producto, precio, cantidad, IVA, subtotal,
   *  total) con un color por ticket, como lo revisa Contabilidad. */
  async getSalesItemsXlsx(
    branchId: string,
    startDate: string,
    endDate: string,
    filter: PosRegisterFilter = {},
  ): Promise<{ bytes: ArrayBuffer; filename: string }> {
    return downloadXlsx(
      '/pos/reports/sales-items/xlsx',
      { startDate, endDate, branchId, ...filter },
      `TICKETS_POR_PRODUCTO_${xlsxStamp()}.xlsx`,
    );
  }

  /** Estados/departamentos del país (endpoint público, catálogo tonic.states)
   *  para el domicilio estructurado del alta. */
  async getStates(
    countryId: string,
  ): Promise<Array<{ id: string; name: string; code?: string }>> {
    const { data } = await api.get('/states', { params: { countryId } });
    return data;
  }

  /** Valida un patrocinador por numero de cliente (para mostrar su nombre). */
  async lookupSponsor(customerNumber: string): Promise<SponsorLookup> {
    const { data } = await api.get(
      `/customers/pos-sponsor/${encodeURIComponent(customerNumber.trim())}`,
    );
    return data;
  }

  /** Busqueda de patrocinadores por nombre o numero (parcial). Incluye
   *  inactivos con isValid=false para poder explicar por que no aplican. */
  async searchSponsors(query: string, limit = 10): Promise<SponsorLookup[]> {
    const { data } = await api.get('/customers/pos-sponsor/search', {
      params: { q: query, limit },
    });
    return data ?? [];
  }

  /** Alta de distribuidor desde POS (patrocinador por numero, kit opcional).
   *  `whatsappMarketingOptIn` solo va en el cuerpo si el cajero marcó la casilla
   *  de consentimiento. El API valida con `forbidNonWhitelisted`: contra un API
   *  que aún no conozca el campo, responde 400 mencionándolo ANTES de crear
   *  nada; en ese caso se reintenta sin el campo y el resultado trae
   *  `whatsappConsentNotSaved: true` para avisar al cajero. */
  async registerDistributor(
    input: PosRegisterDistributorInput,
  ): Promise<PosRegisterDistributorResult> {
    try {
      const { data } = await api.post('/customers/pos-register-distributor', input);
      return data;
    } catch (err) {
      if (
        input.whatsappMarketingOptIn === undefined ||
        !isBadRequestAbout(err, 'whatsappMarketingOptIn')
      ) {
        throw err;
      }
      const sinConsentimiento: PosRegisterDistributorInput = { ...input };
      delete sinConsentimiento.whatsappMarketingOptIn;
      const { data } = await api.post(
        '/customers/pos-register-distributor',
        sinConsentimiento,
      );
      return { ...data, whatsappConsentNotSaved: true };
    }
  }

  /** Alta de cliente preferente desde POS (patrocinador por numero, sin kit). */
  async registerPreferred(
    input: PosRegisterPreferredRequest,
  ): Promise<KitEnrollmentResponse> {
    const { data } = await api.post('/customers/pos-register-preferred', input);
    return data;
  }

  // --------------------------------------------------------------------------
  // TRASPASOS — ENTRADAS A LA SUCURSAL
  // --------------------------------------------------------------------------

  /** Traspasos En Tránsito dirigidos a la sucursal de esta terminal. El backend
   *  ignora branchId del cliente y usa el del device token; lo enviamos solo
   *  como fallback para pruebas desde web. */
  /** Histórico de movimientos de inventario de la sucursal (entradas de
   *  Operación, salidas, traspasos, ajustes, conteos), recientes primero. */
  async getBranchInventoryMovements(
    branchId: string,
    page = 1,
  ): Promise<BranchInventoryMovementList> {
    const { data } = await api.get('/pos/inventory/movements', {
      params: { branchId, page },
    });
    return {
      data: (data.data ?? []).map((m: any) => ({
        id: m.id,
        movementNumber: m.movementNumber,
        movementType: m.movementType,
        movementCategory: m.movementCategory,
        reason: m.reason,
        referenceNumber: m.referenceNumber || undefined,
        notes: m.notes || undefined,
        status: m.status,
        totalItems: m.totalItems != null ? Number(m.totalItems) : undefined,
        totalQuantity:
          m.totalQuantity != null ? Number(m.totalQuantity) : undefined,
        createdAt: m.createdAt,
        requestedByName: m.requestedByName ?? m.requestedBy?.name,
      })),
      total: data.total ?? 0,
      page: data.page ?? page,
      totalPages: data.totalPages ?? 1,
    };
  }

  async getIncomingTransfers(branchId?: string): Promise<IncomingTransfer[]> {
    const { data } = await api.get('/pos/transfers/incoming', {
      params: branchId ? { branchId } : undefined,
    });
    return data ?? [];
  }

  /** Detalle de un traspaso de la sucursal (enviado o recibido), con las
   *  cantidades recibidas si ya se aplicó: para imprimir/reimprimir la lista. */
  async getTransfer(id: string, branchId?: string): Promise<IncomingTransfer> {
    const { data } = await api.get(`/pos/transfers/${id}`, {
      params: branchId ? { branchId } : undefined,
    });
    return data;
  }

  /** Acepta la entrada de un traspaso: aplica el movimiento e ingresa el stock
   *  al destino. */
  async receiveTransfer(
    id: string,
    payload?: ReceiveTransferPayload,
  ): Promise<IncomingTransfer> {
    const { data } = await api.post(
      `/pos/transfers/${id}/receive`,
      payload ?? {},
    );
    return data;
  }

  // --------------------------------------------------------------------------
  // CFDI / DATOS FISCALES
  // --------------------------------------------------------------------------

  async getFiscalRegimes(): Promise<SatCatalogItem[]> {
    const { data } = await api.get('/billing/catalogs/fiscal-regimes');
    return data;
  }

  async getCfdiUses(): Promise<SatCatalogItem[]> {
    const { data } = await api.get('/billing/catalogs/cfdi-uses');
    return data;
  }

  async getPaymentForms(): Promise<SatCatalogItem[]> {
    const { data } = await api.get('/billing/catalogs/payment-forms');
    return data;
  }

  async getFiscalDataByCustomer(customerId: string): Promise<FiscalData[]> {
    const { data } = await api.get(
      `/billing/customers/${customerId}/fiscal-data`,
    );
    return data;
  }

  /** Datos fiscales de un cliente para pre-llenar un formulario: [] si no
   *  tiene (un 404 también se trata como "sin datos", no como error). */
  async getCustomerFiscalData(customerId: string): Promise<FiscalData[]> {
    try {
      const rows = await this.getFiscalDataByCustomer(customerId);
      return Array.isArray(rows) ? rows : [];
    } catch (err) {
      const e = err as { response?: { status?: number } };
      if (e.response?.status === 404) return [];
      throw err;
    }
  }

  /** Crea o actualiza los datos fiscales de un cliente. */
  async saveFiscalData(input: CreateFiscalDataInput): Promise<FiscalData> {
    const { data } = await api.post('/billing/fiscal-data', input);
    return data;
  }

  // --------------------------------------------------------------------------
  // FACTURA GLOBAL (público en general) desde el POS
  // --------------------------------------------------------------------------
  // La sucursal la decide el API con el device token (terminal); branchId
  // viaja para el MODO STAFF (JWT de usuario), donde es obligatorio y el API
  // valida el alcance de sucursal. Nunca se manda acknowledgeGlobal ni
  // conceptMode: el POS usa los defaults de Contabilidad.

  /**
   * Candado de la caja por la factura global del día anterior (2.6.0). El
   * servidor decide con su reloj en la zona de la sucursal: `warn` antes de la
   * hora, `locked` desde la hora. `fresh` = recalcular ya (después de emitir o
   * de guardar el motivo). Un servidor sin la ruta responde 404: quien llama
   * lo trata como «sin candado».
   */
  async getGlobalGate(branchId?: string, fresh = false): Promise<GlobalGate> {
    const { data } = await api.get('/pos/billing/global/gate', {
      params: { ...(branchId ? { branchId } : {}), ...(fresh ? { fresh: '1' } : {}) },
    });
    return data;
  }

  /** Guarda por escrito por qué NO se va a facturar el día pendiente; responde el candado ya liberado. */
  async createGlobalWaiver(
    input: { date: string; reason: string; capturedByName: string },
    branchId?: string,
  ): Promise<GlobalGate> {
    const { data } = await api.post('/pos/billing/global/waiver', {
      ...input,
      ...(branchId ? { branchId } : {}),
    });
    return data;
  }

  /** Estado de la factura global por día local (from..to, YYYY-MM-DD). */
  async getGlobalDays(
    from: string,
    to: string,
    branchId?: string,
  ): Promise<GlobalDayStatusRow[]> {
    const { data } = await api.get('/pos/billing/global/days', {
      params: { from, to, ...(branchId ? { branchId } : {}) },
    });
    return data ?? [];
  }

  /** PDF o XML de la factura global del día (GET /pos/billing/global/:id/pdf|xml,
   *  misma sucursal de la terminal; modo staff manda branchId). Bytes crudos:
   *  el renderer los pasa al main por IPC (invoice:openPdf) para guardarlos y
   *  abrirlos. Antes el POS no tenía forma de descargar la global (solo el admin). */
  async getGlobalInvoiceFile(
    invoiceId: string,
    ext: 'pdf' | 'xml',
    branchId?: string,
    folio?: string | null,
  ): Promise<{ bytes: ArrayBuffer; filename: string }> {
    let res;
    try {
      res = await api.get<ArrayBuffer>(
        `/pos/billing/global/${invoiceId}/${ext}`,
        {
          params: branchId ? { branchId } : undefined,
          responseType: 'arraybuffer',
          timeout: SALE_WRITE_TIMEOUT_MS,
        },
      );
    } catch (err) {
      // Igual que getInvoicePdf: el cuerpo de un 4xx/5xx llega como bytes y
      // se decodifica para que el toast muestre el mensaje del API.
      const e = err as { response?: { data?: unknown } };
      const d = e?.response?.data;
      if (e?.response && (d instanceof ArrayBuffer || ArrayBuffer.isView(d))) {
        try {
          e.response.data = JSON.parse(
            new TextDecoder('utf-8').decode(d as ArrayBuffer | ArrayBufferView),
          );
        } catch {
          e.response.data = undefined;
        }
      }
      throw err;
    }
    const disposition = String(res.headers?.['content-disposition'] ?? '');
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
    const fromHeader = m?.[1] ? decodeURIComponent(m[1].trim()) : '';
    return {
      bytes: res.data,
      filename:
        fromHeader || `factura-global-${folio ?? invoiceId}.${ext}`,
    };
  }

  /** Vista previa (solo lectura) de la global de un día local. */
  async getGlobalPreview(
    date: string,
    branchId?: string,
  ): Promise<GlobalPreview> {
    const { data } = await api.get('/pos/billing/global/preview', {
      params: { date, ...(branchId ? { branchId } : {}) },
    });
    return data;
  }

  /** Pide la global del día que el cajero confirmó en la vista previa
   *  (previewHash). Con `background: true` el API nuevo deja la factura
   *  pendiente, responde al instante (`accepted`) y timbra en segundo plano
   *  (ver getGlobalStatus); un API viejo ignora la bandera y timbra en la
   *  misma petición (devuelve el detalle). Espera hasta 60 s por ese caso. */
  async createGlobalInvoice(
    date: string,
    previewHash: string,
    branchId?: string,
    /** Mig 164: forma de pago del grupo (una global por forma); hash = el del grupo. */
    paymentForm?: string,
  ): Promise<InvoiceDetail | GlobalEmitAccepted> {
    const { data } = await api.post(
      '/pos/billing/global',
      {
        date,
        previewHash,
        background: true,
        ...(branchId ? { branchId } : {}),
        ...(paymentForm ? { paymentForm } : {}),
      },
      { timeout: SALE_WRITE_TIMEOUT_MS },
    );
    return data;
  }

  /** Estado de la emisión en segundo plano de la global de un día (y forma de pago). */
  async getGlobalStatus(
    date: string,
    branchId?: string,
    paymentForm?: string,
  ): Promise<GlobalDayProcess> {
    const { data } = await api.get('/pos/billing/global/status', {
      params: {
        date,
        ...(branchId ? { branchId } : {}),
        ...(paymentForm ? { paymentForm } : {}),
      },
    });
    return data;
  }

  // --------------------------------------------------------------------------
  // CHECADOR DE ASISTENCIA
  // --------------------------------------------------------------------------

  /** Resuelve al empleado por su número (o número NOI) y devuelve su último
   *  toque del día local más el tipo sugerido. La sucursal la decide el API
   *  con el device token; branchId viaja para el MODO STAFF (JWT de usuario),
   *  donde la terminal no identifica sucursal. */
  async lookupAttendanceEmployee(
    employeeNumber: string,
    branchId?: string,
  ): Promise<AttendanceLookupResponse> {
    const { data } = await api.get('/pos/attendance/lookup', {
      params: { employeeNumber, ...(branchId ? { branchId } : {}) },
    });
    return data;
  }

  /** Reconoce por el ROSTRO a quien va a checar (solo cajas con el
   *  reconocimiento encendido; en las demás contesta matched=false con motivo
   *  'disabled'). La foto de este intento no se guarda: la de la checada se
   *  sube al registrar. */
  async identifyAttendanceFace(
    photo: Blob,
    branchId?: string,
  ): Promise<AttendanceIdentifyResponse> {
    const form = new FormData();
    // La sucursal va en el cuerpo (solo cuenta en modo staff; con la licencia
    // de la caja el servidor toma la suya).
    if (branchId) form.append('branchId', branchId);
    form.append('photo', photo, 'foto.jpg');
    const { data } = await api.post('/pos/attendance/identify', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data;
  }

  /** Registra el movimiento del checador con la foto tomada por la webcam.
   *  El Content-Type se pone EXPLÍCITO porque la instancia axios manda
   *  application/json por default y el endpoint es multipart/form-data. */
  async registerAttendance(
    formData: FormData,
    branchId?: string,
  ): Promise<AttendanceEventResponse> {
    if (branchId && !formData.has('branchId')) {
      formData.append('branchId', branchId);
    }
    const { data } = await api.post('/pos/attendance/events', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data;
  }

  // --------------------------------------------------------------------------
  // HELPERS
  // --------------------------------------------------------------------------

  formatCurrency(amount: number, currencySymbol = '$'): string {
    return `${currencySymbol}${amount.toLocaleString('es-MX', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
}

export const posApi = new PosApi();
