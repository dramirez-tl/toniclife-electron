// staff-handoff.ts — Relevo del modo staff a través de una actualización.
//
// La sesión de modo staff vive solo en la memoria del renderer. Cuando el
// operador toca «Reiniciar y actualizar», el renderer la entrega aquí y se
// guarda CIFRADA con safeStorage (DPAPI en Windows: solo la abre el mismo
// usuario de Windows en el mismo equipo) en "staff-handoff.bin". Al volver a
// abrir se lee UNA vez y el archivo se borra en ese mismo momento, sirva o no.
//
// Reglas (las de fondo están en src/lib/staffHandoff.ts):
//  - sin cifrado disponible NO se guarda nada: jamás en texto plano;
//  - leer = borrar; un archivo dañado o de otro usuario se trata como si no
//    existiera;
//  - el contenido no se interpreta aquí: lo valida el renderer (caducidad,
//    misma terminal, inactividad).

import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

function filePath(): string {
  return path.join(app.getPath('userData'), 'staff-handoff.bin');
}

function canEncrypt(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

/** Borra el relevo, si existe. Nunca lanza. */
export function clearStaffHandoff(): void {
  try {
    const file = filePath();
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    /* sin permisos: el contenido caduca solo en minutos */
  }
}

/** Guarda el relevo cifrado. false = no se guardó (sin cifrado o sin permisos). */
export function saveStaffHandoff(payload: unknown): boolean {
  clearStaffHandoff();
  if (!canEncrypt()) return false;
  try {
    const json = JSON.stringify(payload);
    if (typeof json !== 'string' || json.length > 512_000) return false;
    fs.writeFileSync(filePath(), safeStorage.encryptString(json));
    return true;
  } catch {
    clearStaffHandoff();
    return false;
  }
}

/** Lee el relevo y lo BORRA. null = no hay, no se pudo abrir o no es JSON. */
export function takeStaffHandoff(): unknown {
  const file = filePath();
  try {
    if (!fs.existsSync(file)) return null;
    const encrypted = fs.readFileSync(file);
    clearStaffHandoff();
    if (!canEncrypt()) return null;
    return JSON.parse(safeStorage.decryptString(encrypted)) as unknown;
  } catch {
    clearStaffHandoff();
    return null;
  }
}
