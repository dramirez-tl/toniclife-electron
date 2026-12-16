// preload.ts - Puente seguro renderer <-> main.
//
// Por seguridad, el renderer (React) corre con contextIsolation=true y
// nodeIntegration=false. La unica forma de acceder a APIs del SO o a la
// persistencia es a traves de window.toniclife.* expuesto aqui via contextBridge.

import { contextBridge, ipcRenderer } from 'electron';
import type { HardwareFingerprint } from './hardware';
import type { RawSystemReport } from './systemReport';
import type { StoredSession } from './storage';
import type { PrinterConfig, OsPrinterInfo } from './printer';
import type { GoogleSignInResult } from './google';
import type {
  CorteReceiptInput,
  SaleReceiptInput,
  TransferReceiptInput,
  PickupOrderReceiptInput,
} from './receipts';
import type { QuotePayload } from '../src/lib/quoteHtml';
import type { StaffToolsSession } from '../src/lib/staffTools';

type PrinterOpResult = { ok: true } | { ok: false; error: string };

/** Escucha un aviso del main; devuelve cómo dejar de escucharlo. */
function subscribe<A extends unknown[]>(
  channel: string,
  cb: (...args: A) => void,
): () => void {
  const listener = (_evt: unknown, ...args: unknown[]) => cb(...(args as A));
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api = {
  hardware: {
    get: (): Promise<HardwareFingerprint> => ipcRenderer.invoke('hw:get'),
  },
  // Inventario y rendimiento del equipo (2.6.0). Ver electron/systemReport.ts.
  system: {
    report: (): Promise<RawSystemReport> => ipcRenderer.invoke('system:report'),
  },
  session: {
    load: (): Promise<StoredSession | null> => ipcRenderer.invoke('session:load'),
    save: (session: StoredSession): Promise<void> => ipcRenderer.invoke('session:save', session),
    clear: (): Promise<void> => ipcRenderer.invoke('session:clear'),
  },
  // Relevo del modo staff a través de «Reiniciar y actualizar»: cifrado, de un
  // solo uso (leer = borrar). Ver electron/staff-handoff.ts.
  staffHandoff: {
    save: (payload: unknown): Promise<boolean> =>
      ipcRenderer.invoke('staffHandoff:save', payload),
    take: (): Promise<unknown> => ipcRenderer.invoke('staffHandoff:take'),
    clear: (): Promise<void> => ipcRenderer.invoke('staffHandoff:clear'),
  },
  // Ventana «Herramientas» del modo staff (electron/staff-tools.ts). El main
  // comprueba desde qué ventana llega cada llamada.
  staffTools: {
    // Desde la caja, dueña de la sesión.
    open: (session: StaffToolsSession, focus: boolean): Promise<boolean> =>
      ipcRenderer.invoke('staffTools:open', session, focus),
    sync: (session: StaffToolsSession | null): Promise<void> =>
      ipcRenderer.invoke('staffTools:sync', session),
    onRefreshRequest: (
      renew: (staleToken: string) => Promise<string | null>,
    ): (() => void) =>
      subscribe('staffTools:refreshRequest', (id: number, staleToken: string) => {
        void renew(staleToken)
          .catch(() => null)
          .then((token) => ipcRenderer.invoke('staffTools:refreshed', id, token));
      }),
    onActivity: (cb: () => void): (() => void) => subscribe('staffTools:activity', cb),
    // Desde la ventana de herramientas.
    getSession: (): Promise<StaffToolsSession | null> =>
      ipcRenderer.invoke('staffTools:getSession'),
    onSession: (cb: (session: StaffToolsSession) => void): (() => void) =>
      subscribe('staffTools:session', cb),
    refresh: (staleToken: string): Promise<string | null> =>
      ipcRenderer.invoke('staffTools:refresh', staleToken),
    activity: (): Promise<void> => ipcRenderer.invoke('staffTools:activity'),
  },
  // Cola local de ventas guardadas sin conexión (sales-outbox.json, atómico).
  outbox: {
    load: (): Promise<unknown[]> => ipcRenderer.invoke('outbox:load'),
    save: (records: unknown[]): Promise<void> => ipcRenderer.invoke('outbox:save', records),
  },
  window: {
    setTitle: (title: string): Promise<void> => ipcRenderer.invoke('window:setTitle', title),
    close: (): Promise<void> => ipcRenderer.invoke('window:close'),
  },
  app: {
    getUserDataPath: (): Promise<string> =>
      ipcRenderer.invoke('app:getUserDataPath'),
  },
  updater: {
    /** Suscribe al aviso "actualización descargada". Devuelve un unsubscribe. */
    onUpdateDownloaded: (
      cb: (info: { version: string }) => void,
    ): (() => void) => {
      const listener = (_evt: unknown, info: { version: string }) => cb(info);
      ipcRenderer.on('updater:downloaded', listener);
      return () => ipcRenderer.removeListener('updater:downloaded', listener);
    },
    /** Reinicia la app e instala la actualización descargada. */
    install: (): Promise<void> => ipcRenderer.invoke('updater:install'),
    /** Verificación manual de actualizaciones (botón ⟳ del header). */
    check: (): Promise<{
      status: 'dev' | 'up-to-date' | 'update-available' | 'error';
      currentVersion: string;
      latestVersion?: string | null;
      message?: string;
    }> => ipcRenderer.invoke('updater:check'),
  },
  printer: {
    list: (): Promise<OsPrinterInfo[]> => ipcRenderer.invoke('printer:list'),
    loadConfig: (): Promise<PrinterConfig | null> =>
      ipcRenderer.invoke('printer:loadConfig'),
    saveConfig: (config: PrinterConfig): Promise<void> =>
      ipcRenderer.invoke('printer:saveConfig', config),
    testPrint: (
      config: PrinterConfig,
      branchName: string,
    ): Promise<PrinterOpResult> =>
      ipcRenderer.invoke('printer:testPrint', config, branchName),
    openCashDrawer: (config: PrinterConfig): Promise<PrinterOpResult> =>
      ipcRenderer.invoke('printer:openCashDrawer', config),
    printCorte: (
      corte: Omit<CorteReceiptInput, 'paperWidth'>,
    ): Promise<PrinterOpResult> =>
      ipcRenderer.invoke('printer:printCorte', corte),
    printSale: (
      sale: Omit<SaleReceiptInput, 'paperWidth'>,
      openDrawer: boolean,
    ): Promise<PrinterOpResult> =>
      ipcRenderer.invoke('printer:printSale', sale, openDrawer),
    /** Ticket digital: el mismo ticket en PDF (Documentos\Tonic Life\Tickets),
     *  sin importar el modo de impresora; se abre con el visor del SO. */
    saveSalePdf: (
      sale: Omit<SaleReceiptInput, 'paperWidth'>,
    ): Promise<{ ok: true; path: string } | { ok: false; error: string }> =>
      ipcRenderer.invoke('printer:saveSalePdf', sale),
    /** Lista de entrada de un traspaso (casillas para palomear al contar). */
    printTransfer: (
      transfer: Omit<TransferReceiptInput, 'paperWidth'>,
    ): Promise<PrinterOpResult> =>
      ipcRenderer.invoke('printer:printTransfer', transfer),
    /** La misma lista en PDF (histórico), sin importar el modo de impresora. */
    saveTransferPdf: (
      transfer: Omit<TransferReceiptInput, 'paperWidth'>,
    ): Promise<{ ok: true; path: string } | { ok: false; error: string }> =>
      ipcRenderer.invoke('printer:saveTransferPdf', transfer),
    /** Pedido en línea para recoger: hoja de surtido (casillas para palomear)
     *  o comprobante de entrega, según order.mode. */
    printPickupOrder: (
      order: Omit<PickupOrderReceiptInput, 'paperWidth'>,
    ): Promise<PrinterOpResult> =>
      ipcRenderer.invoke('printer:printPickupOrder', order),
    /** La misma hoja en PDF, sin importar el modo de impresora. */
    savePickupOrderPdf: (
      order: Omit<PickupOrderReceiptInput, 'paperWidth'>,
    ): Promise<{ ok: true; path: string } | { ok: false; error: string }> =>
      ipcRenderer.invoke('printer:savePickupOrderPdf', order),
  },
  // Cotización del carrito: imagen para pegar en el correo, PNG o PDF.
  quote: {
    preview: (
      payload: QuotePayload,
    ): Promise<
      | { ok: true; dataUrl: string; width: number; height: number }
      | { ok: false; error: string }
    > => ipcRenderer.invoke('quote:preview', payload),
    copyImage: (payload: QuotePayload): Promise<PrinterOpResult> =>
      ipcRenderer.invoke('quote:copyImage', payload),
    saveImage: (
      payload: QuotePayload,
    ): Promise<{ ok: true; path: string } | { ok: false; error: string }> =>
      ipcRenderer.invoke('quote:saveImage', payload),
    savePdf: (
      payload: QuotePayload,
    ): Promise<{ ok: true; path: string } | { ok: false; error: string }> =>
      ipcRenderer.invoke('quote:savePdf', payload),
  },
  invoice: {
    /** Guarda el PDF de la factura en la carpeta temporal y lo abre con el
     *  visor del SO (desde ahí el cajero lo imprime o lo guarda). */
    openPdf: (
      filename: string,
      bytes: Uint8Array,
      options?: { saveTo?: 'downloads' },
    ): Promise<PrinterOpResult> =>
      ipcRenderer.invoke('invoice:openPdf', { filename, bytes, ...options }),
  },
  shell: {
    /** Abre un enlace en el navegador del SO; el main solo admite WhatsApp y
     *  páginas de toniclife.com (boleto digital de un evento). */
    openExternal: (url: string): Promise<PrinterOpResult> =>
      ipcRenderer.invoke('shell:openExternal', url),
  },
  google: {
    /** Modo staff: abre el navegador del SO con Google y regresa el código
     *  (PKCE) para que el API lo cambie por la sesión. Nunca lanza. */
    signIn: (clientId: string): Promise<GoogleSignInResult> =>
      ipcRenderer.invoke('google:signIn', clientId),
    /** Cancela el intento en curso (el operador cerró el modal). */
    cancel: (): Promise<void> => ipcRenderer.invoke('google:cancel'),
  },
};

contextBridge.exposeInMainWorld('toniclife', api);

export type ToniclifeAPI = typeof api;
