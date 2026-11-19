// staffHandoff.ts — Relevo del modo staff a través de una ACTUALIZACIÓN (lógica PURA).
//
// El modo staff vive solo en memoria: al cerrar la aplicación se pierde, a
// propósito (la caja de una sucursal es compartida). Pero «Reiniciar y
// actualizar» también cierra la aplicación, y quien estaba trabajando en modo
// staff tenía que volver a entrar después de cada versión nueva (pedido de
// Sistemas, 19-nov-2026).
//
// El relevo conserva la sesión SOLO a través de ese reinicio:
//  - se guarda únicamente al tocar «Reiniciar y actualizar» (nunca al cerrar
//    la aplicación de otra forma), cifrado con el almacén del sistema;
//  - sirve una sola vez: al arrancar se lee y se borra;
//  - caduca a los pocos minutos (lo que tarda en instalarse y volver a abrir);
//  - solo vale en la misma terminal (misma licencia);
//  - NO alarga la sesión: el reloj de inactividad sigue contando desde el
//    último movimiento de antes de actualizar.
// Así una actualización deja la sesión como estaba, ni más corta ni más larga.

import { isStaffIdle } from '@/lib/staffIdle';
import type { StaffBranch, StaffUser } from '@/stores/staff-session.store';

/** Lo que tarda, con holgura, en instalarse la actualización y volver a abrir. */
export const STAFF_HANDOFF_MAX_AGE_MS = 10 * 60_000;

/** Reloj del equipo ajustado hacia atrás durante el reinicio: se tolera un minuto. */
const CLOCK_SKEW_MS = 60_000;

export interface StaffHandoff {
  v: 1;
  /** Cuándo se tocó «Reiniciar y actualizar». */
  savedAt: number;
  /** Último movimiento del operador antes de actualizar. */
  lastActivityAt: number;
  /** Licencia de la terminal donde se guardó. */
  terminalLicenseId: string;
  user: StaffUser;
  accessToken: string;
  refreshToken: string;
  branches: StaffBranch[];
  selectedBranch: StaffBranch | null;
}

/** Lo que se toma del estado de la sesión para armar el relevo. */
export interface StaffSessionSnapshot {
  user: StaffUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  branches: StaffBranch[];
  selectedBranch: StaffBranch | null;
  lastActivityAt: number;
}

/**
 * Arma el relevo. null = no hay nada que conservar (nadie en modo staff, sin
 * sucursal elegida o sin saber en qué terminal estamos).
 */
export function buildStaffHandoff(
  session: StaffSessionSnapshot,
  nowMs: number,
  terminalLicenseId: string | null | undefined,
): StaffHandoff | null {
  const licenseId = (terminalLicenseId ?? '').trim();
  if (!licenseId) return null;
  if (!session.user || !session.accessToken || !session.refreshToken) return null;
  if (!session.selectedBranch) return null;
  return {
    v: 1,
    savedAt: nowMs,
    lastActivityAt: session.lastActivityAt,
    terminalLicenseId: licenseId,
    user: session.user,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    branches: session.branches,
    selectedBranch: session.selectedBranch,
  };
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const isBranch = (value: unknown): value is StaffBranch => {
  const b = value as Partial<StaffBranch> | null;
  return !!b && typeof b === 'object' && isText(b.id) && isText(b.code) && isText(b.name);
};

/** Lo leído del disco, validado campo por campo. null = no sirve. */
export function parseStaffHandoff(raw: unknown): StaffHandoff | null {
  if (!raw || typeof raw !== 'object') return null;
  const h = raw as Partial<StaffHandoff>;
  if (h.v !== 1) return null;
  if (!Number.isFinite(h.savedAt) || !Number.isFinite(h.lastActivityAt)) return null;
  if (!isText(h.terminalLicenseId) || !isText(h.accessToken) || !isText(h.refreshToken)) return null;
  const user = h.user as Partial<StaffUser> | null | undefined;
  if (!user || typeof user !== 'object' || !isText(user.id) || !isText(user.email)) return null;
  if (!Array.isArray(h.branches) || !h.branches.every(isBranch)) return null;
  if (!isBranch(h.selectedBranch)) return null;
  return h as StaffHandoff;
}

export type StaffHandoffVerdict =
  /** Se puede restaurar. */
  | 'ok'
  /** Pasó demasiado tiempo desde que se tocó «Reiniciar y actualizar». */
  | 'expired'
  /** Ya había pasado el tiempo de inactividad de su rol: la sesión se habría cerrado sola. */
  | 'idle'
  /** Se guardó en otra terminal (otra licencia). */
  | 'other-terminal';

/** ¿Se restaura? El reloj de inactividad cuenta desde ANTES de actualizar. */
export function staffHandoffVerdict(
  handoff: StaffHandoff,
  nowMs: number,
  terminalLicenseId: string | null | undefined,
): StaffHandoffVerdict {
  if (handoff.terminalLicenseId !== (terminalLicenseId ?? '').trim()) return 'other-terminal';
  const age = nowMs - handoff.savedAt;
  if (!Number.isFinite(age) || age > STAFF_HANDOFF_MAX_AGE_MS || age < -CLOCK_SKEW_MS) return 'expired';
  if (isStaffIdle(handoff.lastActivityAt, nowMs, handoff.user.roleCode)) return 'idle';
  return 'ok';
}
