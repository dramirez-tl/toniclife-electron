// staffIdle.ts — Cierre automático del modo staff por inactividad (lógica PURA).
//
// El modo staff da acceso corporativo encima de una caja que en sucursal es
// COMPARTIDA: si alguien lo deja abierto, la siguiente persona operaría a su
// nombre. Por eso se cierra solo a los 15 minutos sin teclado ni clics.
//
// 18-nov-2026 (pedido de Sistemas, "se nos cierra seguido la sesión"): Call
// Center trabaja toda la jornada en SU equipo y en una semana 7 agentes
// entraron 185 veces al modo staff. Para el rol `call_center` la inactividad
// permitida es de una jornada (10 horas); los demás roles siguen en 15 minutos.
// La sesión sigue viviendo solo en memoria: al cerrar la aplicación se pierde.
// Única excepción (19-nov-2026): «Reiniciar y actualizar» la conserva a través
// de ese reinicio (lib/staffHandoff.ts) SIN reiniciar este reloj: la inactividad
// sigue contando desde el último movimiento de antes de actualizar.

/** Inactividad permitida en una caja compartida (todos los roles salvo los de abajo). */
export const STAFF_IDLE_TIMEOUT_MS = 15 * 60_000;

/** Inactividad permitida para quien trabaja la jornada completa en su propio equipo. */
export const STAFF_IDLE_TIMEOUT_WORKDAY_MS = 10 * 60 * 60_000;

/** Roles (código del JWT, `staffUser.roleCode`) con inactividad de jornada. */
export const STAFF_WORKDAY_IDLE_ROLES: readonly string[] = ['call_center'];

const norm = (roleCode: string | null | undefined): string => (roleCode ?? '').trim().toLowerCase();

/** Cuánto puede estar sin uso el modo staff antes de cerrarse, según el rol de quien entró. */
export function staffIdleTimeoutMs(roleCode: string | null | undefined): number {
  return STAFF_WORKDAY_IDLE_ROLES.includes(norm(roleCode))
    ? STAFF_IDLE_TIMEOUT_WORKDAY_MS
    : STAFF_IDLE_TIMEOUT_MS;
}

/**
 * ¿Ya pasó el tiempo de inactividad? Un reloj que se movió hacia atrás (ajuste de
 * hora del equipo) no cuenta como inactividad.
 */
export function isStaffIdle(
  lastActivityAt: number,
  nowMs: number,
  roleCode: string | null | undefined,
): boolean {
  if (!Number.isFinite(lastActivityAt) || !Number.isFinite(nowMs)) return false;
  return nowMs - lastActivityAt > staffIdleTimeoutMs(roleCode);
}

/** "15 minutos" / "10 horas": para decirle a la persona por qué se cerró. */
export function staffIdleLabel(roleCode: string | null | undefined): string {
  const minutes = Math.round(staffIdleTimeoutMs(roleCode) / 60_000);
  if (minutes < 60) return `${minutes} minutos`;
  const hours = minutes / 60;
  return Number.isInteger(hours) ? `${hours} horas` : `${minutes} minutos`;
}
