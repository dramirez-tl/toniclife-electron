// Candado de la caja por la factura global del día anterior (2.6.0, lógica PURA).
//
// Operaciones (vía Sistemas, 8-dic-2026): «necesitamos una alerta para que a las
// 11 am no los deje avanzar hasta que terminen la facturación del día anterior, y
// si aún no la tienen y no la van a hacer… que pongan el motivo por escrito de por
// qué no se va a realizar».
//
// Quién decide es el SERVIDOR (GET /pos/billing/global/gate), con su reloj en la
// zona de la sucursal: `warn` antes de la hora, `locked` desde la hora. La caja
// solo lo pinta. Si el servidor no tiene la ruta, el candado está apagado o la
// consulta falla, la caja NO se bloquea.

export interface GlobalGateDay {
  /** Día pendiente (YYYY-MM-DD, día local de la sucursal). */
  localDate: string;
  /** ready | blocked | pending_reissue */
  status: string;
  blockReason: string | null;
  /** Lo que falta por facturar. */
  total: number;
  ticketCount: number;
  /** El servidor dice que la caja puede emitir lo que falta. */
  canEmitFromPos: boolean;
}

export interface GlobalGateWaiver {
  reason: string;
  capturedByName: string | null;
  createdAt: string;
}

export interface GlobalGate {
  enabled: boolean;
  /** 'HH:mm' desde la que bloquea. */
  hour: string;
  /** Hoy y ahora en la zona de la sucursal, según el servidor. */
  localDate: string;
  localTime: string;
  locked: boolean;
  warn: boolean;
  day: GlobalGateDay | null;
  waiver: GlobalGateWaiver | null;
}

/** Topes del servidor (billing/lib/global-gate.lib.ts). */
export const WAIVER_REASON_MIN = 10;
export const WAIVER_REASON_MAX = 500;
export const WAIVER_NAME_MIN = 3;
export const WAIVER_NAME_MAX = 80;

/** ¿Hay que detener la venta? Solo con el candado encendido, bloqueado y con día. */
export function gateBlocks(gate: GlobalGate | null | undefined): gate is GlobalGate & { day: GlobalGateDay } {
  return !!gate && gate.enabled && gate.locked && gate.day !== null;
}

/** ¿Hay que avisar (todavía no bloquea)? */
export function gateWarns(gate: GlobalGate | null | undefined): gate is GlobalGate & { day: GlobalGateDay } {
  return !!gate && gate.enabled && gate.warn && !gate.locked && gate.day !== null;
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

/** Días naturales entre dos fechas YYYY-MM-DD (b − a). */
function daysBetween(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  return Number.isFinite(ta) && Number.isFinite(tb) ? Math.round((tb - ta) / 86_400_000) : NaN;
}

/**
 * Cómo nombrar el día pendiente: «ayer, lunes 7 de diciembre» o, si no fue ayer
 * (fin de semana, día sin abrir), «el sábado 5 de diciembre».
 */
export function gateDayText(dayIso: string, todayIso: string): string {
  const t = Date.parse(`${dayIso}T00:00:00Z`);
  if (!Number.isFinite(t)) return dayIso;
  const d = new Date(t);
  const label = `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} de ${MONTHS[d.getUTCMonth()]}`;
  return daysBetween(dayIso, todayIso) === 1 ? `ayer, ${label}` : `el ${label}`;
}

/** Con su preposición: «de ayer, lunes 7 de diciembre» / «del sábado 5 de diciembre». */
export function gateDayOfText(dayIso: string, todayIso: string): string {
  const text = gateDayText(dayIso, todayIso);
  return text.startsWith('el ') ? `d${text}` : `de ${text}`;
}

/** «de ayer» / «del sábado 5 de diciembre» (para títulos cortos). */
export function gateDayShort(dayIso: string, todayIso: string): string {
  if (daysBetween(dayIso, todayIso) === 1) return 'de ayer';
  const t = Date.parse(`${dayIso}T00:00:00Z`);
  if (!Number.isFinite(t)) return `del ${dayIso}`;
  const d = new Date(t);
  return `del ${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} de ${MONTHS[d.getUTCMonth()]}`;
}

/**
 * Por qué la caja no puede emitir lo que falta, en palabras de la sucursal.
 * null = sí puede emitir.
 */
export function gateCannotEmitReason(day: GlobalGateDay, invoicingEnabled: boolean): string | null {
  if (!invoicingEnabled) {
    return 'Esta caja tiene la facturación apagada: la enciende Sistemas.';
  }
  if (day.canEmitFromPos) return null;
  if (day.status === 'pending_reissue') {
    return 'La factura global de ese día quedó por volver a emitir: la reexpide Contabilidad.';
  }
  switch (day.blockReason) {
    case 'attempt_in_progress':
      return 'La factura global de ese día se está generando. Espera unos minutos: la caja se libera sola al terminar.';
    case 'stale_error':
      return 'Un intento anterior quedó en error: Contabilidad lo revisa desde el admin.';
    case 'terminals_off':
      return 'Alguna caja de la sucursal tiene la facturación apagada: la enciende Sistemas.';
    case 'tickets':
      return 'Hay tickets de ese día con un problema que resuelve Contabilidad (por ejemplo, un producto sin regla de IVA).';
    default:
      return 'Lo que falta de ese día (cobros «Por definir») lo factura Contabilidad.';
  }
}

export interface WaiverFormProblems {
  reason: string | null;
  name: string | null;
}

/** Lo que falta en el formulario del motivo (null = bien). */
export function waiverFormProblems(reason: string, name: string): WaiverFormProblems {
  const r = reason.replace(/\s+/g, ' ').trim();
  const n = name.replace(/\s+/g, ' ').trim();
  return {
    reason:
      r.length < WAIVER_REASON_MIN
        ? `Escribe el motivo (al menos ${WAIVER_REASON_MIN} letras).`
        : r.length > WAIVER_REASON_MAX
          ? `El motivo no puede pasar de ${WAIVER_REASON_MAX} letras.`
          : null,
    name:
      n.length < WAIVER_NAME_MIN
        ? 'Escribe tu nombre.'
        : n.length > WAIVER_NAME_MAX
          ? `El nombre no puede pasar de ${WAIVER_NAME_MAX} letras.`
          : null,
  };
}

/** Cada cuánto preguntar al servidor: seguido cuando avisa o bloquea, espaciado si no. */
export function gatePollMs(gate: GlobalGate | null | undefined): number | false {
  if (!gate) return 5 * 60_000;
  // Apagado: se vuelve a mirar de vez en cuando (Sistemas lo puede encender).
  if (!gate.enabled) return 10 * 60_000;
  if (gate.locked) return 60_000;
  if (gate.warn) return 2 * 60_000;
  // Día al corriente o con motivo: basta revisar cada 15 min (cambia mañana).
  return 15 * 60_000;
}
