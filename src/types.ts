// Tipos compartidos por el renderer.

import type { QuotePayload } from './lib/quoteHtml';
import type { StaffToolsSession } from './lib/staffTools';
import type { RawSystemReportLike } from './lib/systemReport';

export interface HardwareInfo {
  hostname: string;
  cpuModel: string;
  osPlatform: string;
  osRelease: string;
  primaryMac: string;
  totalMemoryGb: number;
  cpuCount: number;
}

export interface HardwareFingerprint {
  fingerprint: string;
  info: HardwareInfo;
}

export interface StoredSession {
  deviceToken: string;
  expiresAt: number;
  license: {
    id: string;
    licenseKey: string;
    label?: string;
    status: string;
    activatedAt: string;
  };
  branch: {
    id: string;
    code: string;
    name: string;
    timezone?: string;
    currencyCode?: string;
    ticketName?: string;
    /** Encabezado y pie del ticket que configura la sucursal (texto libre). */
    ticketHeader?: string;
    ticketFooter?: string;
    /** Clave legacy de la sucursal (ej. "254"). */
    legacyKey?: string;
    /** País de la sucursal (branches.country_id → countries). undefined si no asignado. */
    country?: { code: string; name: string };
  };
  /**
   * Último estado conocido del interruptor global de operación del POS.
   * Se persiste para que, en un arranque sin conexión, la terminal recuerde si
   * estaba liberada o bloqueada (se reconfirma con el server en cuanto conecta).
   */
  operations?: {
    enabled: boolean;
    message?: string;
    /** Facturación habilitada en esta terminal (piloto doble captura: false =
     *  ocultar "Requiere factura"; la factura se emite en el sistema legacy). */
    invoicingEnabled?: boolean;
    /** Checador de asistencia habilitado en esta terminal (rollout terminal por
     *  terminal desde /admin/sistema). undefined = APAGADO (fail-closed). */
    attendanceEnabled?: boolean;
    /** El Checador de esta caja reconoce por el rostro. undefined = APAGADO. */
    faceRecognitionEnabled?: boolean;
  };
}

export interface LicenseConflictPayload {
  licenseKey: string;
  activatedAt: string;
  existingHardwareFingerprint: string;
  existingHardwareInfo: HardwareInfo;
  branch: {
    id: string;
    code: string;
    name: string;
  };
}

export interface ActivationResponse {
  deviceToken: string;
  expiresIn: number;
  license: {
    id: string;
    licenseKey: string;
    label?: string;
    status: string;
    activatedAt: string;
  };
  branch: {
    id: string;
    code: string;
    name: string;
    timezone?: string;
    currencyCode?: string;
    ticketName?: string;
    /** Encabezado y pie del ticket que configura la sucursal (texto libre). */
    ticketHeader?: string;
    ticketFooter?: string;
    /** Clave legacy de la sucursal (ej. "254"). */
    legacyKey?: string;
    /** País de la sucursal (branches.country_id → countries). undefined si no asignado. */
    country?: { code: string; name: string };
  };
}

/** Respuesta de GET /pos-licenses/me. */
export interface TerminalLicenseInfo {
  licenseId: string;
  licenseKey: string;
  label?: string;
  status: 'active';
  activatedAt: string;
  lastSeenAt: string;
  branch: {
    id: string;
    code: string;
    name: string;
    timezone?: string;
    currencyCode?: string;
    ticketName?: string;
    /** Encabezado y pie del ticket que configura la sucursal (texto libre). */
    ticketHeader?: string;
    ticketFooter?: string;
    /** Clave legacy de la sucursal (ej. "254"). */
    legacyKey?: string;
    /** País de la sucursal (branches.country_id → countries). undefined si no asignado. */
    country?: { code: string; name: string };
    isPosEnabled: boolean;
    posInventoryLocked: boolean;
    lockMessage: string | null;
  };
  hardware: {
    fingerprint: string;
    info: Record<string, unknown>;
  };
  /** Interruptor global de operación del POS (system_settings pos.operations_enabled). */
  operationsEnabled: boolean;
  /** Leyenda a mostrar cuando operationsEnabled=false. */
  operationsMessage?: string;
  /** Facturación habilitada en esta terminal (undefined en APIs viejas = true). */
  invoicingEnabled?: boolean;
  /** Checador de asistencia habilitado en esta terminal (rollout por terminal);
   *  undefined en APIs viejas = false (fail-closed: el botón no se muestra). */
  attendanceEnabled?: boolean;
  /** El Checador de esta caja reconoce por el rostro (interruptor por caja en el
   *  admin). undefined en APIs viejas = false: se checa con número. */
  faceRecognitionEnabled?: boolean;
  serverTime: string;
}

/** Respuesta de POST /pos-licenses/heartbeat. */
export interface HeartbeatResponse {
  ok: true;
  serverTime: string;
  status: 'active';
  nextHeartbeatInSeconds: number;
  /** Interruptor global de operación del POS (re-aplicado en cada latido). */
  operationsEnabled: boolean;
  operationsMessage?: string;
  /** Facturación habilitada en esta terminal (undefined en APIs viejas = true). */
  invoicingEnabled?: boolean;
  /** Checador de asistencia habilitado en esta terminal (rollout por terminal);
   *  undefined en APIs viejas = false (fail-closed: el botón no se muestra). */
  attendanceEnabled?: boolean;
  /** El Checador de esta caja reconoce por el rostro (interruptor por caja en el
   *  admin). undefined en APIs viejas = false: se checa con número. */
  faceRecognitionEnabled?: boolean;
  /** Bloqueo por conteo de inventario (respaldo del socket — dictamen 2.1.5). */
  posInventoryLocked?: boolean;
  /** Leyenda a mostrar cuando posInventoryLocked=true. */
  lockMessage?: string;
  /** Pausa de inventario para auditoría de la sucursal (2.6.0; respaldo del
   *  socket). Ausente en servidores que no la conocen. */
  inventoryPause?: { active: boolean; since: string | null };
  /** true si esta versión está por debajo de pos.min_app_version (dictamen 2.3.3). */
  updateRequired?: boolean;
  /** Versión mínima forzada configurada en el server. */
  minAppVersion?: string;
}

// ============================================================================
// IMPRESORA TERMICA (espejo de electron/printer.ts)
// ============================================================================

export interface PrinterConfig {
  connection: 'network' | 'system' | 'pdf' | 'none';
  host?: string;
  port?: number;
  deviceName?: string;
  hasCashDrawer: boolean;
  paperWidth: 58 | 80;
  /** Impresora de MATRIZ DE PUNTO: tickets solo texto ("TONICLIFE" en vez
   *  del logo gráfico, que estas impresoras imprimen como basura). */
  dotMatrix?: boolean;
}

export interface OsPrinterInfo {
  name: string;
  displayName: string;
  description: string;
  status: number;
  isDefault: boolean;
}

export type PrinterOpResult = { ok: true } | { ok: false; error: string };

/** Payload del corte del dia para el handler de impresion (espejo de
 *  electron/receipts.ts CorteReceiptInput sin paperWidth — la elige el main
 *  desde la config persistida). */
export interface CorteReceiptPayload {
  branchName: string;
  /** Día del corte o, con rango, el "Desde" (YYYY-MM-DD). */
  date: string;
  /** "Hasta" del rango; ausente o igual a `date` = corte de un solo día. */
  dateTo?: string;
  /** Caja filtrada ("Caja: …" en el ticket); ausente = todas las cajas. */
  terminalLabel?: string;
  currencySymbol: string;
  cashier?: string;
  totalSales: number;
  totalAmount: number;
  averageTicket: number;
  itemsSold: number;
  totalRefunds: number;
  refundsCount: number;
  payments: Array<{ label: string; amount: number }>;
  /** Pedidos en línea de la sucursal (cobrados en la tienda, no en la caja):
   *  se imprimen aparte, con el total de la sucursal (caja + en línea). */
  online?: {
    count: number;
    total: number;
    branchTotal: number;
    payments: Array<{ label: string; count: number; amount: number }>;
    orders: Array<{ orderNumber: string; tag: string; total: number }>;
  };
  /** Desglose por terminal (solo se imprime si la sucursal tiene varias). */
  terminals?: Array<{ label: string; salesCount: number; amount: number }>;
  sales: Array<{
    saleNumber: string;
    createdAt: string;
    customerName?: string;
    total: number;
    /** Etiqueta de la terminal que cobró (columna solo con varias terminales). */
    terminal?: string;
    /** Día local de la sucursal (YYYY-MM-DD): el ticket agrupa por día cuando
     *  el corte abarca varios. */
    day?: string;
  }>;
}

/** Payload del ticket de venta (espejo de electron/receipts.ts
 *  SaleReceiptInput sin paperWidth — la elige el main desde la config). */
export interface SaleReceiptPayload {
  branchName: string;
  ticketName?: string;
  /** Encabezado y pie del ticket de la sucursal (branch.ticketHeader / ticketFooter). */
  ticketHeader?: string;
  ticketFooter?: string;
  saleNumber: string;
  createdAt: string;
  cashier?: string;
  customerName?: string;
  /** Número de distribuidor/cliente (cotejo ante homónimos). */
  customerNumber?: string;
  currencySymbol: string;
  items: Array<{
    name: string;
    /** Clave del producto: el ticket la imprime entre paréntesis antes del nombre. */
    sku?: string;
    quantity: number;
    unitPrice: number;
    /** Bruto CON impuesto del renglón ANTES del cupón (lo que se imprime). */
    total: number;
    /** Descuento MANUAL de línea en el espacio del precio (nunca la parte del
     *  cupón prorrateada). */
    lineDiscount?: number;
    /** true = el precio incluye el impuesto (MX); false = se añade (US). */
    taxIncluded?: boolean;
    /** Tasa del renglón (decimal): solo los renglones con impuesto opinan
     *  sobre `taxIncluded`. */
    taxRate?: number;
    /** Contenido de un kit/paquete/promo (lo que se entrega); quantity ya
     *  viene multiplicada por la cantidad de kits vendidos. */
    components?: Array<{ name: string; quantity: number }>;
    /** Regalo a $0 de una campaña de membresía: se imprime "Regalo" en vez
     *  del precio unitario. */
    gift?: boolean;
    /** Promoción de temporada del renglón (mig 186): se imprime debajo
     *  ("3x2: 1 pieza gratis", "Precio especial: -$789"). */
    promoLabel?: string;
  }>;
  /** Base sin impuesto YA con el descuento prorrateado (regla 29-oct-2026). */
  subtotal: number;
  /** Descuento global (cupón o manual) CON impuesto: lo que ve el cliente. */
  discountAmount: number;
  /** Impuesto YA con el descuento prorrateado; subtotal + taxAmount = total. */
  taxAmount: number;
  total: number;
  /** Código del cupón aplicado: la fila del descuento del ticket dice
   *  "Cupón X" (sin él, "Descuento"). */
  couponCode?: string;
  payments: Array<{ label: string; amount: number }>;
  amountReceived?: number;
  changeGiven: number;
  /** Moneda de la venta (MXN/USD…) — se imprime bajo el TOTAL. */
  currencyCode?: string;
  /** Puntos de ESTA venta (el ticket los imprime sin decimales). */
  salePoints?: number;
  /** Saldo del periodo DESPUÉS de la venta ("Puntos totales"). */
  periodPoints?: number;
  /** Campaña de membresía aplicada a la venta: bloque MEMBRESÍA del ticket. */
  membership?: SaleReceiptMembership;
  /** Promociones canjeadas en la venta: bloque PROMOCIÓN del ticket. */
  promotions?: SaleReceiptPromotion[];
  /** Promociones de temporada aplicadas (mig 186): bloque PROMOCIONES DE
   *  TEMPORADA del ticket. */
  seasonalPromotions?: SaleReceiptSeasonalPromotion[];
  /** Venta guardada sin conexión (cola local): folio provisional; el ticket
   *  imprime "VENTA POR SINCRONIZAR". */
  pendingSync?: boolean;
}

/** Bloque PROMOCIONES DE TEMPORADA del ticket (espejo de electron/receipts.ts). */
export interface SaleReceiptSeasonalPromotion {
  code: string;
  name: string;
  typeLabel: string;
  times: number;
  discountAmount: number;
}

/** Bloque PROMOCIÓN del ticket (espejo de electron/receipts.ts
 *  SaleReceiptPromotion). */
export interface SaleReceiptPromotion {
  code: string;
  name: string;
  minPointsRequired: number;
  pointsAtGrant: number;
  /** true = alcanzada y canjeada en esta misma compra. */
  grantedBySale: boolean;
  items: Array<{ name: string; quantity: number }>;
}

/** Lista de entrada de un traspaso (espejo de electron/receipts.ts
 *  TransferReceiptInput sin paperWidth — la elige el main desde la config). */
export interface TransferReceiptPayload {
  branchName: string;
  ticketName?: string;
  movementNumber: string;
  originBranchName: string;
  destinationBranchName: string;
  /** 'in' = esta sucursal recibe; 'out' = esta sucursal envió. */
  direction: 'in' | 'out';
  /** 'pending' = por recibir (casillas en blanco); 'received' = ya aplicado. */
  status: 'pending' | 'received';
  sentAt?: string;
  sentBy?: string;
  receivedAt?: string;
  receivedBy?: string;
  reason?: string;
  notes?: string;
  items: Array<{
    sku?: string;
    name: string;
    quantity: number;
    quantityReceived?: number;
  }>;
}

/** Hoja de surtido o comprobante de entrega de un pedido en línea para
 *  recoger en sucursal (espejo de electron/receipts.ts PickupOrderReceiptInput
 *  sin paperWidth — la elige el main desde la config). */
export interface PickupOrderReceiptPayload {
  branchName: string;
  ticketName?: string;
  /** 'picking' = hoja de surtido (casillas en blanco para palomear);
   *  'handoff' = comprobante de entrega (con quién recogió y línea de firma). */
  mode: 'picking' | 'handoff';
  /** Folio del pedido (TL2611110001). */
  orderNumber: string;
  /** "Por surtir", "Listo para recoger", "Entregado"… */
  statusLabel?: string;
  customerName?: string;
  /** Número de distribuidor. */
  customerNumber?: string;
  /** Quién recoge según el pedido, solo si no es el comprador. */
  recipientName?: string;
  phone?: string;
  /** ISO: cuándo se pagó. */
  paidAt?: string;
  /** Nota que dejó el comprador. */
  buyerNotes?: string;
  items: Array<{
    sku?: string;
    name: string;
    quantity: number;
    /** Producto bajo pedido. */
    madeToOrder?: boolean;
    personalization?: string;
    /** Piezas de REGALO de una promoción (renglón a $0). */
    gift?: boolean;
    /** Piezas de un kit/paquete/promo; quantity = piezas a juntar (ya
     *  multiplicada por la cantidad del renglón). */
    components?: Array<{ sku?: string; name: string; quantity: number }>;
  }>;
  /** Total de piezas del pedido. */
  totalUnits: number;
  /** De ese total, cuántas son de regalo (promociones). */
  giftUnits?: number;
  /** Solo en el comprobante de entrega. */
  receivedByName?: string;
  /** ISO. */
  deliveredAt?: string;
  deliveredByName?: string;
  handoffTerminal?: string;
  /** Nota de la sucursal. */
  branchNotes?: string;
}

/** Bloque MEMBRESÍA del ticket (espejo de electron/receipts.ts
 *  SaleReceiptMembership). */
export interface SaleReceiptMembership {
  /** Nombre de la campaña. */
  name: string;
  code?: string;
  /** applied = posición otorgada; pending/failed = pendiente de aplicar;
   *  reverted = anulada (venta cancelada). */
  status: 'pending' | 'applied' | 'reverted' | 'failed';
  /** "Premium" / "Básico". */
  positionLabel: string;
  /** Regalos; delivered=false = sin existencia, no entregado. */
  gifts: Array<{ name: string; quantity: number; delivered: boolean }>;
  couponCode?: string | null;
  couponPercent?: number | null;
  /** YYYY-MM-DD */
  couponValidUntil?: string | null;
}

declare global {
  interface Window {
    toniclife: {
      hardware: {
        get: () => Promise<HardwareFingerprint>;
      };
      /** Inventario y rendimiento del equipo (2.6.0); lo normaliza lib/systemReport.ts. */
      system?: {
        report: () => Promise<RawSystemReportLike>;
      };
      session: {
        load: () => Promise<StoredSession | null>;
        save: (session: StoredSession) => Promise<void>;
        clear: () => Promise<void>;
      };
      /** Cola local de ventas guardadas sin conexión (archivo atómico en userData). */
      outbox: {
        load: () => Promise<unknown[]>;
        save: (records: unknown[]) => Promise<void>;
      };
      /** Relevo del modo staff a través de «Reiniciar y actualizar» (cifrado, de un solo uso). */
      staffHandoff: {
        /** false = no se guardó (el equipo no ofrece cifrado). */
        save: (payload: unknown) => Promise<boolean>;
        /** Lo lee y lo BORRA. null = no hay. */
        take: () => Promise<unknown>;
        clear: () => Promise<void>;
      };
      /** Ventana «Herramientas» del modo staff (electron/staff-tools.ts). */
      staffTools: {
        /** Desde la caja: la abre o la trae al frente. */
        open: (session: StaffToolsSession, focus: boolean) => Promise<boolean>;
        /** Desde la caja: token renovado, o null al terminar el modo staff. */
        sync: (session: StaffToolsSession | null) => Promise<void>;
        onRefreshRequest: (renew: (staleToken: string) => Promise<string | null>) => () => void;
        onActivity: (cb: () => void) => () => void;
        /** Desde la ventana de herramientas. */
        getSession: () => Promise<StaffToolsSession | null>;
        onSession: (cb: (session: StaffToolsSession) => void) => () => void;
        refresh: (staleToken: string) => Promise<string | null>;
        activity: () => Promise<void>;
      };
      window: {
        setTitle: (title: string) => Promise<void>;
        close: () => Promise<void>;
      };
      app: {
        getUserDataPath: () => Promise<string>;
      };
      shell: {
        /** Abre un enlace en el navegador del SO (solo WhatsApp y toniclife.com). */
        openExternal: (url: string) => Promise<PrinterOpResult>;
      };
      /** Google Sign-In del modo staff (electron/google.ts): navegador del SO + código PKCE. */
      google: {
        signIn: (
          clientId: string,
        ) => Promise<
          | { ok: true; code: string; codeVerifier: string; redirectUri: string }
          | { ok: false; error: string; cancelled?: boolean }
        >;
        cancel: () => Promise<void>;
      };
      updater: {
        onUpdateDownloaded: (
          cb: (info: { version: string }) => void,
        ) => () => void;
        install: () => Promise<void>;
        /** Verificación manual de actualizaciones (no espera el ciclo de 4h). */
        check: () => Promise<{
          status: 'dev' | 'up-to-date' | 'update-available' | 'error';
          currentVersion: string;
          latestVersion?: string | null;
          message?: string;
        }>;
      };
      printer: {
        list: () => Promise<OsPrinterInfo[]>;
        loadConfig: () => Promise<PrinterConfig | null>;
        saveConfig: (config: PrinterConfig) => Promise<void>;
        testPrint: (
          config: PrinterConfig,
          branchName: string,
        ) => Promise<PrinterOpResult>;
        openCashDrawer: (config: PrinterConfig) => Promise<PrinterOpResult>;
        printCorte: (
          corte: CorteReceiptPayload,
        ) => Promise<PrinterOpResult>;
        printSale: (
          sale: SaleReceiptPayload,
          openDrawer: boolean,
        ) => Promise<PrinterOpResult>;
        /** Ticket digital (PDF) sin importar el modo de impresora. */
        saveSalePdf: (
          sale: SaleReceiptPayload,
        ) => Promise<{ ok: true; path: string } | { ok: false; error: string }>;
        /** Lista de entrada de un traspaso (casillas para palomear). */
        printTransfer: (
          transfer: TransferReceiptPayload,
        ) => Promise<PrinterOpResult>;
        /** La misma lista en PDF (histórico). */
        saveTransferPdf: (
          transfer: TransferReceiptPayload,
        ) => Promise<{ ok: true; path: string } | { ok: false; error: string }>;
        /** Hoja de surtido o comprobante de entrega de un pedido en línea. */
        printPickupOrder: (
          order: PickupOrderReceiptPayload,
        ) => Promise<PrinterOpResult>;
        /** Lo mismo en PDF, sin importar el modo de impresora. */
        savePickupOrderPdf: (
          order: PickupOrderReceiptPayload,
        ) => Promise<{ ok: true; path: string } | { ok: false; error: string }>;
      };
      /** Cotización del carrito: imagen para pegar en el correo, PNG o PDF. */
      quote: {
        preview: (
          payload: QuotePayload,
        ) => Promise<
          | { ok: true; dataUrl: string; width: number; height: number }
          | { ok: false; error: string }
        >;
        copyImage: (payload: QuotePayload) => Promise<PrinterOpResult>;
        saveImage: (
          payload: QuotePayload,
        ) => Promise<{ ok: true; path: string } | { ok: false; error: string }>;
        savePdf: (
          payload: QuotePayload,
        ) => Promise<{ ok: true; path: string } | { ok: false; error: string }>;
      };
      invoice: {
        /** Guarda el PDF de la factura en la carpeta temporal del usuario y lo
         *  abre con el visor del SO (desde ahí se imprime o se guarda). */
        openPdf: (
          filename: string,
          bytes: Uint8Array,
          /** saveTo 'downloads': lo guarda en Descargas (PDF del corte) en vez de temporales. */
          options?: { saveTo?: 'downloads' },
        ) => Promise<PrinterOpResult>;
      };
    };
  }
}
