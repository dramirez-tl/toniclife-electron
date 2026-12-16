// staff-tools.ts — Ventana «Herramientas» del modo staff (Call Center, 16-dic-2026).
//
// Segunda ventana del mismo POS: la persona atiende una llamada ahí y deja la
// venta abierta en la caja. Es el MISMO build (index.html?window=staff-tools) y
// trabaja con la sesión que ya se abrió en la caja; aquí nadie vuelve a entrar.
//
// La dueña de la sesión es SIEMPRE la ventana de la caja:
//  - manda la sesión por IPC; vive solo en memoria, nunca se escribe a disco;
//  - si el token vence, esta ventana le pide a la caja que lo renueve (un solo
//    lugar renueva y la caja decide si la sesión sigue);
//  - al salir del modo staff, cerrarse por inactividad o cerrar la caja, esta
//    ventana se cierra con todo lo que tenía en pantalla.

import { BrowserWindow, ipcMain, screen, type IpcMainInvokeEvent } from 'electron';
import type { StaffToolsSession } from '../src/lib/staffTools';

/** Si la caja no contesta en este tiempo, la petición original falla y ya. */
const REFRESH_TIMEOUT_MS = 20_000;

interface StaffToolsDeps {
  getMainWindow: () => BrowserWindow | null;
  /** Crea la ventana ya protegida (sin navegación) pero oculta y sin cargar. */
  createWindow: (options: Electron.BrowserWindowConstructorOptions) => BrowserWindow;
  /** Carga el renderer de las herramientas en la ventana. */
  load: (win: BrowserWindow) => void;
}

let toolsWindow: BrowserWindow | null = null;
let session: StaffToolsSession | null = null;
let refreshSeq = 0;
const refreshes = new Map<number, (accessToken: string | null) => void>();

const alive = (win: BrowserWindow | null): win is BrowserWindow => !!win && !win.isDestroyed();

/** Lo que llega por IPC se valida: una sesión a medias no abre la ventana. */
function parseSession(raw: unknown): StaffToolsSession | null {
  const s = raw as Partial<StaffToolsSession> | null;
  if (!s || typeof s !== 'object') return null;
  if (typeof s.userId !== 'string' || !s.userId) return null;
  if (typeof s.accessToken !== 'string' || !s.accessToken) return null;
  return {
    userId: s.userId,
    fullName: typeof s.fullName === 'string' ? s.fullName : '',
    accessToken: s.accessToken,
  };
}

export function closeStaffTools(): void {
  session = null;
  for (const resolve of refreshes.values()) resolve(null);
  refreshes.clear();
  // destroy() y no close(): que nada en la página pueda detener el cierre.
  if (alive(toolsWindow)) toolsWindow.destroy();
  toolsWindow = null;
}

/** Con dos pantallas, en la que no ocupa la caja; con una, centrada. */
function boundsFor(main: BrowserWindow | null): Electron.Rectangle {
  const displays = screen.getAllDisplays();
  const used = main ? screen.getDisplayMatching(main.getBounds()) : screen.getPrimaryDisplay();
  const { workArea } = displays.find((d) => d.id !== used.id) ?? used;
  const width = Math.min(1360, workArea.width);
  const height = Math.min(880, workArea.height);
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height,
  };
}

export function setupStaffTools({ getMainWindow, createWindow, load }: StaffToolsDeps): void {
  const fromMain = (event: IpcMainInvokeEvent): boolean => {
    const main = getMainWindow();
    return alive(main) && event.sender === main.webContents;
  };
  const fromTools = (event: IpcMainInvokeEvent): boolean =>
    alive(toolsWindow) && event.sender === toolsWindow.webContents;

  // ----- La ventana de la caja -----

  ipcMain.handle('staffTools:open', (event, raw: unknown, focus: unknown): boolean => {
    if (!fromMain(event)) return false;
    const next = parseSession(raw);
    if (!next) return false;
    if (alive(toolsWindow) && session?.userId === next.userId) {
      if (toolsWindow.isMinimized()) toolsWindow.restore();
      toolsWindow.show();
      toolsWindow.focus();
      return true;
    }
    closeStaffTools();
    session = next;
    const win = createWindow({
      ...boundsFor(getMainWindow()),
      title: 'Herramientas · Tonic Life POS',
      minWidth: 900,
      minHeight: 600,
      backgroundColor: '#FFFFFF',
    });
    toolsWindow = win;
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      // Al entrar al modo staff se abre sin quitarle el teclado a la caja.
      if (focus === true) win.show();
      else win.showInactive();
    });
    win.on('closed', () => {
      if (toolsWindow !== win) return;
      toolsWindow = null;
      session = null;
    });
    load(win);
    return true;
  });

  // null = terminó el modo staff. Otro usuario = la ventana del anterior se cierra.
  ipcMain.handle('staffTools:sync', (event, raw: unknown): void => {
    if (!fromMain(event)) return;
    const next = parseSession(raw);
    if (!next || (session && session.userId !== next.userId)) {
      closeStaffTools();
      return;
    }
    if (!alive(toolsWindow)) return;
    session = next;
    toolsWindow.webContents.send('staffTools:session', next);
  });

  ipcMain.handle('staffTools:refreshed', (event, id: unknown, accessToken: unknown): void => {
    if (!fromMain(event)) return;
    refreshes.get(Number(id))?.(typeof accessToken === 'string' ? accessToken : null);
  });

  // ----- La ventana de herramientas -----

  ipcMain.handle('staffTools:getSession', (event): StaffToolsSession | null =>
    fromTools(event) ? session : null,
  );

  ipcMain.handle('staffTools:refresh', (event, staleToken: unknown): Promise<string | null> => {
    const main = getMainWindow();
    if (!fromTools(event) || !alive(main)) return Promise.resolve(null);
    const id = ++refreshSeq;
    return new Promise((resolve) => {
      const finish = (accessToken: string | null) => {
        clearTimeout(timer);
        refreshes.delete(id);
        resolve(accessToken);
      };
      const timer = setTimeout(() => finish(null), REFRESH_TIMEOUT_MS);
      refreshes.set(id, finish);
      main.webContents.send('staffTools:refreshRequest', id, staleToken);
    });
  });

  // Trabajar aquí también cuenta como actividad para el cierre por inactividad.
  ipcMain.handle('staffTools:activity', (event): void => {
    const main = getMainWindow();
    if (fromTools(event) && alive(main)) main.webContents.send('staffTools:activity');
  });
}
