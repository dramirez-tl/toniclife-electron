// Pausa de inventario para auditoría (2.6.0, lógica PURA).
//
// Operaciones (vía Sistemas, 8-dic-2026): mientras auditan una sucursal, sus
// existencias quedan congeladas pero la caja sigue vendiendo; lo vendido se
// aplica cuando Operaciones libera. «Estaría genial que se pusiera en un
// contorno de un color naranja para saber que se está realizando esa auditoría».
//
// La caja NO cambia cómo vende: el congelado lo hace el servidor. Aquí solo se
// pinta el aviso con el estado que mandan el socket ('pos:inventory-pause') y el
// latido (inventoryPause). Un servidor que no conoce la pausa no manda nada.

export interface PosInventoryPauseState {
  active: boolean;
  /** Desde cuándo (ISO), si el servidor lo dijo. */
  since: string | null;
}

export const NO_INVENTORY_PAUSE: PosInventoryPauseState = { active: false, since: null };

/** Lo que llegue del servidor, saneado: cualquier cosa rara = sin pausa. */
export function normalizeInventoryPause(raw: unknown): PosInventoryPauseState {
  if (!raw || typeof raw !== 'object') return NO_INVENTORY_PAUSE;
  const value = raw as { active?: unknown; since?: unknown };
  if (value.active !== true) return NO_INVENTORY_PAUSE;
  const since =
    typeof value.since === 'string' && Number.isFinite(Date.parse(value.since)) ? value.since : null;
  return { active: true, since };
}

/** ¿Cambió el estado? (para no volver a pintar con cada latido). */
export function sameInventoryPause(a: PosInventoryPauseState, b: PosInventoryPauseState): boolean {
  return a.active === b.active && a.since === b.since;
}

const dayKey = (date: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

/**
 * «desde las 10:32 a. m.» si empezó hoy; «desde ayer…» no se adivina: si fue
 * otro día se da la fecha («desde el 7 dic, 4:05 p. m.»). null si no se sabe.
 */
export function inventoryPauseSinceText(
  since: string | null,
  now: Date,
  timeZone = 'America/Mexico_City',
): string | null {
  if (!since) return null;
  const start = new Date(since);
  if (!Number.isFinite(start.getTime())) return null;
  let zone = timeZone;
  try {
    new Intl.DateTimeFormat('es-MX', { timeZone: zone });
  } catch {
    zone = 'America/Mexico_City';
  }
  const time = new Intl.DateTimeFormat('es-MX', {
    timeZone: zone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(start);
  if (dayKey(start, zone) === dayKey(now, zone)) return `desde las ${time}`;
  const day = new Intl.DateTimeFormat('es-MX', { timeZone: zone, day: 'numeric', month: 'short' }).format(start);
  return `desde el ${day}, ${time}`;
}
