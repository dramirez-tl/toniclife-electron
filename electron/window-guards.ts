// window-guards.ts — Lo que comparten todas las ventanas del POS: no navegan a
// otro sitio, no abren ventanas por su cuenta y traen copiar/pegar con el mouse.

import { Menu, type BrowserWindow } from 'electron';

/**
 * El POS es una SPA local: no hay razón legítima para navegar a otro sitio ni
 * abrir ventanas nuevas — un enlace malicioso/typo queda bloqueado (dictamen 2.2.3).
 */
export function guardNavigation(win: BrowserWindow, devServerUrl: string | undefined): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    const allowed =
      (devServerUrl && url.startsWith(devServerUrl)) || url.startsWith('file://');
    if (!allowed) {
      event.preventDefault();
    }
  });
}

/**
 * Menú contextual (clic derecho) en campos de texto: Electron NO trae uno por
 * defecto, así que "pegar" con el mouse no existía — el cajero copiaba un número
 * de distribuidor y no podía pegarlo en el buscador. Cortar/Copiar/Pegar en
 * cualquier input editable; Copiar sobre texto seleccionado.
 */
export function attachEditMenu(win: BrowserWindow): void {
  win.webContents.on('context-menu', (_event, params) => {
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
}
