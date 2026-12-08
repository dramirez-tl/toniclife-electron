// main.ts - Entry point del proceso main de Electron.
//
// Responsabilidades:
//   - Crear la ventana del POS (fullscreen-ready, sin menu de chrome dev).
//   - Registrar handlers IPC: hardware fingerprint + persistencia de sesion.
//   - Aplicar reglas de seguridad: contextIsolation, nodeIntegration off.
//   - En dev: cargar Vite dev server. En prod: cargar el build estatico.

import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  session as electronSession,
  shell,
} from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { computeHardwareFingerprint } from './hardware';
import { collectSystemReport, startSystemSampler } from './systemReport';
import { logUpdater, setupAutoUpdater } from './updater';
import { repairVersionedShortcuts } from './shortcut';
import {
  copyQuoteImage,
  previewQuote,
  saveQuoteImage,
  saveQuotePdf,
} from './quote';
import type { QuotePayload } from '../src/lib/quoteHtml';
import { loadSession, saveSession, clearSession, type StoredSession } from './storage';
import { loadOutbox, saveOutbox } from './outbox';
import {
  clearStaffHandoff,
  saveStaffHandoff,
  takeStaffHandoff,
} from './staff-handoff';
import { startGoogleSignIn, cancelGoogleSignIn } from './google';
import {
  loadPrinterConfig,
  savePrinterConfig,
  testPrint,
  printCorte,
  printSale,
  saveSalePdf,
  printTransfer,
  saveTransferPdf,
  printPickupOrder,
  savePickupOrderPdf,
  openCashDrawer,
  listOsPrinters,
  type PrinterConfig,
} from './printer';
import { warmUpRawPrinter, disposeRawPrinterWorker } from './printraw';
import type {
  CorteReceiptInput,
  SaleReceiptInput,
  TransferReceiptInput,
  PickupOrderReceiptInput,
} from './receipts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Dev y app INSTALADA no comparten estado (sesión/licencia/impresora): en dev
// el userData lleva sufijo -dev. Sin esto, en la máquina de desarrollo ambas
// leen el mismo session.bin y un "Cerrar sesión" en dev liberaría la licencia
// de la instalación real (y viceversa).
if (!app.isPackaged) {
  app.setPath('userData', `${app.getPath('userData')}-dev`);
}

// VITE_DEV_SERVER_URL es inyectado por vite-plugin-electron en dev.
const VITE_DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;
const RENDERER_DIST = path.join(__dirname, '..', 'dist');

let mainWindow: BrowserWindow | null = null;

// ============================================================================
// SINGLE INSTANCE + LOG DE ERRORES
// ============================================================================

// Dos instancias del POS = dos sesiones de caja/heartbeats compitiendo (y dos
// checadores peleando por la misma camara: caso Acapulco, 17-sep-2026). La
// segunda instancia sale de inmediato y la primera recupera el foco.
//
// OJO: app.quit() es ASINCRONO. En Windows, con el disco ocupado, el evento
// 'ready' alcanzaba a disparar y a crear una segunda ventana antes de que el
// cierre terminara, asi que el POS quedaba abierto dos veces. app.exit() no
// espera a nada y la copia sobrante desaparece sin llegar a pintar ventana.
// Ademas whenReady queda condicionado al candado (cinturon doble).
const gotInstanceLock = app.requestSingleInstanceLock();

// Checador (2.5.2): el detector de rostros del navegador, para revisar que la
// foto de la checada traiga un rostro, como la app de las tabletas. Se enciende
// SOLO esa funcion (no las demas funciones experimentales del navegador). Si el
// equipo no la tiene, el Checador sigue igual que antes.
app.commandLine.appendSwitch('enable-blink-features', 'FaceDetector');
if (!gotInstanceLock) {
  app.exit(0);
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

// Errores no capturados del proceso main: log a archivo (userData/logs) para
// poder diagnosticar caídas en sucursal sin DevTools. No se relanza la app.
function logFatal(kind: string, err: unknown): void {
  try {
    const logsDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const msg =
      err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
    fs.appendFileSync(
      path.join(logsDir, 'main.log'),
      `[${new Date().toISOString()}] ${kind}: ${msg}\n`,
      'utf-8',
    );
  } catch {
    // sin permisos de escritura: no hay nada más que hacer
  }
  console.error(`[main] ${kind}:`, err);
}

process.on('uncaughtException', (err) => logFatal('uncaughtException', err));
process.on('unhandledRejection', (reason) =>
  logFatal('unhandledRejection', reason),
);

function createWindow(): void {
  mainWindow = new BrowserWindow({
    title: 'Tonic Life POS',
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#3E667D',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // necesario para que el preload use node:os
    },
  });

  // Abrir maximizada (POS de mostrador). El 1280x800 queda como tamaño al restaurar.
  mainWindow.maximize();

  // ===== Hardening de navegación (dictamen 2.2.3) =====
  // El POS es una SPA local: no hay razón legítima para navegar a otro sitio
  // ni abrir ventanas nuevas — un enlace malicioso/typo quedaría bloqueado.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed =
      (VITE_DEV_SERVER_URL && url.startsWith(VITE_DEV_SERVER_URL)) ||
      url.startsWith('file://');
    if (!allowed) {
      event.preventDefault();
    }
  });

  // ESCALA ADAPTATIVA para pantallas chicas (ej. monitores 1280x1024 5:4 de
  // sucursal): la UI está diseñada para ~1440px+ de ancho; en ventanas más
  // angostas todo se ve "grande y amontonado" (header encimado, 1.5 columnas
  // de catálogo). Se aplica un zoom proporcional (ancho/1440, piso 0.78) para
  // que una pantalla de 1280 se vea como una de 1440. En pantallas grandes el
  // zoom es exactamente 1.0 — no cambia nada.
  const applyAdaptiveZoom = () => {
    const win = mainWindow;
    if (!win || win.isDestroyed()) return;
    const [width] = win.getContentSize();
    const zoom = Math.min(1, Math.max(0.78, width / 1440));
    win.webContents.setZoomFactor(zoom);
  };
  let zoomTimer: NodeJS.Timeout | null = null;
  const applyAdaptiveZoomDebounced = () => {
    if (zoomTimer) clearTimeout(zoomTimer);
    zoomTimer = setTimeout(applyAdaptiveZoom, 120);
  };
  mainWindow.webContents.on('did-finish-load', applyAdaptiveZoom);
  mainWindow.on('resize', applyAdaptiveZoomDebounced);
  mainWindow.on('maximize', applyAdaptiveZoomDebounced);
  mainWindow.on('unmaximize', applyAdaptiveZoomDebounced);

  // Menú contextual (clic derecho) en campos de texto: Electron NO trae uno
  // por defecto, así que "pegar" con el mouse no existía — el cajero copiaba
  // un número de distribuidor y no podía pegarlo en el buscador. Cortar/
  // Copiar/Pegar en cualquier input editable; Copiar sobre texto seleccionado.
  mainWindow.webContents.on('context-menu', (_event, params) => {
    if (params.isEditable) {
      Menu.buildFromTemplate([
        { label: 'Cortar', role: 'cut', enabled: params.editFlags.canCut },
        { label: 'Copiar', role: 'copy', enabled: params.editFlags.canCopy },
        { label: 'Pegar', role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        {
          label: 'Seleccionar todo',
          role: 'selectAll',
          enabled: params.editFlags.canSelectAll,
        },
      ]).popup();
    } else if (params.selectionText.trim()) {
      Menu.buildFromTemplate([{ label: 'Copiar', role: 'copy' }]).popup();
    }
  });

  if (VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(VITE_DEV_SERVER_URL);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(path.join(RENDERER_DIST, 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ============================================================================
// IPC HANDLERS
// ============================================================================

ipcMain.handle('hw:get', () => computeHardwareFingerprint());

// Inventario y rendimiento del equipo (2.6.0): solo lectura, nunca lanza.
ipcMain.handle('system:report', () => collectSystemReport());

ipcMain.handle('session:load', () => loadSession());

ipcMain.handle('session:save', (_evt, session: StoredSession) => {
  saveSession(session);
});

ipcMain.handle('session:clear', () => {
  clearSession();
  // Sin terminal no hay modo staff que conservar.
  clearStaffHandoff();
});

// Relevo del modo staff a través de «Reiniciar y actualizar» (staff-handoff.ts):
// se guarda cifrado justo antes de reiniciar y se lee UNA vez al volver.
ipcMain.handle('staffHandoff:save', (_evt, payload: unknown) =>
  saveStaffHandoff(payload),
);

ipcMain.handle('staffHandoff:take', () => takeStaffHandoff());

ipcMain.handle('staffHandoff:clear', () => {
  clearStaffHandoff();
});

// Cola local de ventas (escritura atómica en userData; ver outbox.ts).
ipcMain.handle('outbox:load', () => loadOutbox());

ipcMain.handle('outbox:save', (_evt, records: unknown[]) => {
  saveOutbox(records);
});

ipcMain.handle('window:setTitle', (_evt, title: string) => {
  if (mainWindow) mainWindow.setTitle(title);
});

ipcMain.handle('window:close', () => {
  if (mainWindow) mainWindow.close();
});

// Diagnostico: ruta donde Electron guarda la sesion (session.json) y la
// configuracion de la impresora (printer.json).
ipcMain.handle('app:getUserDataPath', () => app.getPath('userData'));

// ----- Abrir un enlace en el navegador del SO -----
//
// La ventana del POS no navega ni abre ventanas (hardening de arriba); lo
// único que sale al navegador es una lista corta de destinos: WhatsApp (mandar
// el boleto digital de un evento al cliente, CEDEAS 21-oct-2026) y las páginas
// públicas de Tonic Life (el boleto mismo). Cualquier otra URL se rechaza.
const EXTERNAL_URL_HOSTS = ['wa.me', 'api.whatsapp.com', 'web.whatsapp.com'];
function isAllowedExternalUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return (
      EXTERNAL_URL_HOSTS.includes(host) ||
      host === 'toniclife.com' ||
      host.endsWith('.toniclife.com')
    );
  } catch {
    return false;
  }
}
ipcMain.handle(
  'shell:openExternal',
  async (_evt, url: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (typeof url !== 'string' || !isAllowedExternalUrl(url)) {
      return { ok: false, error: 'Enlace no permitido desde el POS' };
    }
    try {
      await shell.openExternal(url);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);

// ----- Google Sign-In del modo staff (ver google.ts) -----

// Abre el navegador del SO con Google y regresa el código PKCE; el renderer
// lo manda al API (POST /auth/google/desktop). Nunca lanza.
ipcMain.handle('google:signIn', (_evt, clientId: string) =>
  startGoogleSignIn(clientId),
);
ipcMain.handle('google:cancel', () => cancelGoogleSignIn());

// ----- Factura CFDI (PDF) -----

// El renderer descarga el PDF por el API (Bearer de la terminal) y lo manda
// aquí porque sólo el main puede escribir a disco y abrir el visor del SO
// (Adobe/Edge, desde donde el cajero imprime). Va a la carpeta temporal del
// usuario: no queda en el userData y el SO la limpia. Nunca lanza: devuelve
// { ok:false } para que el toast muestre el motivo.
ipcMain.handle(
  'invoice:openPdf',
  async (
    _evt,
    payload: { filename: string; bytes: Uint8Array; saveTo?: 'downloads' },
  ) => {
    try {
      // Sólo caracteres seguros: evita rutas relativas o nombres inválidos
      // en Windows si el Content-Disposition trajera algo raro.
      const safe = String(payload?.filename ?? '')
        .replace(/[^A-Za-z0-9._-]/g, '_')
        .replace(/^\.+/, '');
      const filename = safe && safe !== '_' ? safe : 'factura.pdf';
      const bytes = payload?.bytes;
      if (!bytes || !bytes.byteLength) {
        return { ok: false, error: 'El PDF llegó vacío' };
      }
      // saveTo 'downloads' (PDF del corte, 3-nov-2026): el archivo queda en
      // Descargas del usuario para imprimirlo o copiarlo a una USB; si ya
      // existe uno con ese nombre se numera en vez de pisarlo.
      const toDownloads = payload?.saveTo === 'downloads';
      const dir = toDownloads
        ? app.getPath('downloads')
        : path.join(app.getPath('temp'), 'toniclife-facturas');
      fs.mkdirSync(dir, { recursive: true });
      let file = path.join(dir, filename);
      if (toDownloads && fs.existsSync(file)) {
        const ext = path.extname(filename);
        const base = filename.slice(0, filename.length - ext.length);
        for (let i = 2; i < 100 && fs.existsSync(file); i += 1) {
          file = path.join(dir, `${base} (${i})${ext}`);
        }
      }
      try {
        fs.writeFileSync(file, Buffer.from(bytes));
      } catch (writeErr) {
        // Adobe/Edge dejan bloqueado el PDF mientras está abierto en Windows
        // (EBUSY/EPERM al reescribirlo). El nombre es por factura, así que el
        // archivo que ya está en disco es el mismo: se abre de nuevo sin
        // reescribirlo en vez de fallar con un error crudo del SO.
        const code = (writeErr as NodeJS.ErrnoException | undefined)?.code;
        const locked = code === 'EBUSY' || code === 'EPERM';
        if (!locked || !fs.existsSync(file)) throw writeErr;
      }
      // shell.openPath resuelve '' si abrió; si no, el texto del error del SO.
      const err = await shell.openPath(file);
      if (err) return { ok: false, error: err };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);

// ----- Impresora termica -----

ipcMain.handle('printer:list', () => listOsPrinters(mainWindow));
ipcMain.handle('printer:loadConfig', () => loadPrinterConfig());
ipcMain.handle('printer:saveConfig', (_evt, config: PrinterConfig) => {
  savePrinterConfig(config);
  // Si acaban de configurar impresora de sistema, dejar el worker RAW listo
  // para que el primer ticket no pague el arranque.
  if (config.connection === 'system') warmUpRawPrinter();
});
ipcMain.handle(
  'printer:testPrint',
  async (_evt, config: PrinterConfig, branchName: string) => {
    try {
      await testPrint(config, branchName);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);
ipcMain.handle(
  'printer:openCashDrawer',
  async (_evt, config: PrinterConfig) => {
    try {
      await openCashDrawer(config);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);
ipcMain.handle(
  'printer:printCorte',
  async (_evt, corte: Omit<CorteReceiptInput, 'paperWidth'>) => {
    try {
      await printCorte(corte);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);
ipcMain.handle(
  'printer:printSale',
  async (
    _evt,
    sale: Omit<SaleReceiptInput, 'paperWidth'>,
    openDrawer: boolean,
  ) => {
    try {
      await printSale(sale, !!openDrawer);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);
// Ticket digital (PDF) de una venta, sin importar el modo de impresora.
ipcMain.handle(
  'printer:saveSalePdf',
  async (_evt, sale: Omit<SaleReceiptInput, 'paperWidth'>) => {
    try {
      const path = await saveSalePdf(sale);
      return { ok: true, path };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);
// Lista de entrada de un traspaso (casillas para palomear) y su PDF.
ipcMain.handle(
  'printer:printTransfer',
  async (_evt, transfer: Omit<TransferReceiptInput, 'paperWidth'>) => {
    try {
      await printTransfer(transfer);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);
ipcMain.handle(
  'printer:saveTransferPdf',
  async (_evt, transfer: Omit<TransferReceiptInput, 'paperWidth'>) => {
    try {
      const path = await saveTransferPdf(transfer);
      return { ok: true, path };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);
// Pedido en línea para recoger en sucursal: hoja de surtido o comprobante de
// entrega (según order.mode) y su PDF.
ipcMain.handle(
  'printer:printPickupOrder',
  async (_evt, order: Omit<PickupOrderReceiptInput, 'paperWidth'>) => {
    try {
      await printPickupOrder(order);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);
ipcMain.handle(
  'printer:savePickupOrderPdf',
  async (_evt, order: Omit<PickupOrderReceiptInput, 'paperWidth'>) => {
    try {
      const path = await savePickupOrderPdf(order);
      return { ok: true, path };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);

// Cotización del carrito (electron/quote.ts): vista previa, copiar como imagen
// (para pegarla en el correo) y guardar en PNG o PDF.
const quoteError = (err: unknown) => ({
  ok: false as const,
  error: err instanceof Error ? err.message : String(err),
});
ipcMain.handle('quote:preview', async (_evt, payload: QuotePayload) => {
  try {
    return { ok: true, ...(await previewQuote(payload)) };
  } catch (err) {
    return quoteError(err);
  }
});
ipcMain.handle('quote:copyImage', async (_evt, payload: QuotePayload) => {
  try {
    await copyQuoteImage(payload);
    return { ok: true };
  } catch (err) {
    return quoteError(err);
  }
});
ipcMain.handle('quote:saveImage', async (_evt, payload: QuotePayload) => {
  try {
    return { ok: true, path: await saveQuoteImage(payload) };
  } catch (err) {
    return quoteError(err);
  }
});
ipcMain.handle('quote:savePdf', async (_evt, payload: QuotePayload) => {
  try {
    return { ok: true, path: await saveQuotePdf(payload) };
  } catch (err) {
    return quoteError(err);
  }
});

// ============================================================================
// APP LIFECYCLE
// ============================================================================

app.whenReady().then(() => {
  // Sin el candado de instancia unica no se arranca nada (ver arriba).
  if (!gotInstanceLock) return;

  // Uso de CPU y memoria mientras la caja está abierta (una lectura por minuto).
  startSystemSampler();

  // Permisos del renderer: por default Electron CONCEDE todo lo que se pida.
  // Aquí solo pasan los que el POS usa de verdad:
  //   - 'media': la webcam del checador de asistencia.
  //   - 'clipboard-sanitized-write': botones "copiar" (clave de licencia,
  //     contraseña temporal del alta); sin él, navigator.clipboard.writeText
  //     se rechaza en silencio.
  // Todo lo demás (geolocalización, notificaciones, USB/HID, lectura del
  // portapapeles, captura de pantalla…) se niega.
  const ALLOWED_PERMISSIONS = new Set(['media', 'clipboard-sanitized-write']);
  electronSession.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      callback(ALLOWED_PERMISSIONS.has(permission));
    },
  );
  electronSession.defaultSession.setPermissionCheckHandler(
    (_webContents, permission) => ALLOWED_PERMISSIONS.has(permission),
  );

  createWindow();

  // Auto-actualización (solo empaquetado; en dev es no-op con log).
  setupAutoUpdater(() => mainWindow);

  // El acceso directo lleva la versión en el nombre y el instalador a veces
  // lo deja con una versión vieja: se corrige aquí, sin frenar el arranque.
  setTimeout(() => repairVersionedShortcuts(logUpdater), 3000);

  // Impresora de sistema configurada: precalentar el worker RAW (arranque de
  // PowerShell + compilación del C#) para que el PRIMER ticket salga rápido.
  if (loadPrinterConfig()?.connection === 'system') warmUpRawPrinter();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('quit', () => {
  disposeRawPrinterWorker();
});
