// Reglas del Checador de la caja (las mismas de la app de las tabletas):
// lo registrado hoy con su hora a la vista, la comida repartida en varias
// salidas, y qué hacer cuando el rostro no se reconoce. Puro (sin React) para
// poder probarlo.

import type {
  AttendanceEventResponse,
  AttendanceEventType,
  AttendanceIdentifyMissReason,
  AttendanceLookupResponse,
} from '@/types/pos';

/** Los cuatro pasos del día, en su orden. */
export const ATTENDANCE_STEPS: AttendanceEventType[] = [
  'check_in',
  'break_out',
  'break_in',
  'check_out',
];

/** 'HH:MM:SS' (hora local que manda el API, en 24 h) → '9:02 a.m.'. */
export function hour12(localTime?: string | null): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(localTime ?? '');
  if (!m) return '--:--';
  const h = Number(m[1]);
  if (!Number.isFinite(h) || h > 23) return '--:--';
  const suffix = h < 12 ? 'a.m.' : 'p.m.';
  const shown = h % 12 === 0 ? 12 : h % 12;
  return `${shown}:${m[2]} ${suffix}`;
}

/**
 * Lo que la persona ya registró hoy, por paso, con su hora local. Cada paso
 * va UNA vez al día (el servidor rechaza repetirlo): el botón de un paso ya
 * registrado se apaga y enseña su hora. Con un API anterior (sin
 * `todayEvents`) solo se conoce el último movimiento.
 */
export function stepsDoneToday(
  lookup: Pick<AttendanceLookupResponse, 'todayEvents' | 'lastEvent'>,
): Partial<Record<AttendanceEventType, string>> {
  const events =
    lookup.todayEvents ?? (lookup.lastEvent ? [lookup.lastEvent] : []);
  const done: Partial<Record<AttendanceEventType, string>> = {};
  for (const e of events) {
    // Si por una corrección hubiera dos del mismo tipo, cuenta el primero.
    if (!(e.eventType in done)) done[e.eventType] = e.localTime;
  }
  return done;
}

/** ¿Ya registró los cuatro pasos de hoy? */
export function allStepsDone(
  done: Partial<Record<AttendanceEventType, string>>,
): boolean {
  return ATTENDANCE_STEPS.every((s) => s in done);
}

/**
 * El paso que se resalta: el que sugiere el servidor si sigue pendiente; si
 * no, el primero pendiente. null = ya no queda ninguno.
 */
export function highlightedStep(
  suggested: AttendanceEventType | null | undefined,
  done: Partial<Record<AttendanceEventType, string>>,
): AttendanceEventType | null {
  if (suggested && !(suggested in done)) return suggested;
  return ATTENDANCE_STEPS.find((s) => !(s in done)) ?? null;
}

// ---------------------------------------------------------------------------
// 2.5.4: la comida en varias salidas (Sistemas, 3-dic-2026)
// ---------------------------------------------------------------------------
//
// "El tiempo de la comida puede repartirse y acumularse en el mismo día en una
// o varias salidas… para seguir manteniendo los 4 botones." La entrada y la
// salida van una vez al día; la salida a comer y el regreso se registran varias
// veces, alternados. Qué se puede registrar AHORA lo dice el servidor
// (`allowedTypes`); con un servidor anterior, cada paso va una vez, como antes.

type DayLookup = Pick<
  AttendanceLookupResponse,
  | 'todayEvents'
  | 'lastEvent'
  | 'allowedTypes'
  | 'suggestedType'
  | 'breakMinutes'
  | 'breakLimitMinutes'
>;

/** ¿El servidor reparte la comida en varias salidas? */
export function splitMeals(lookup: Pick<DayLookup, 'allowedTypes'>): boolean {
  return Array.isArray(lookup.allowedTypes);
}

/**
 * Las horas locales de cada paso de hoy, en orden (la comida puede traer
 * varias). Con un API anterior solo se conoce el último movimiento.
 */
export function stepHoursToday(
  lookup: Pick<DayLookup, 'todayEvents' | 'lastEvent'>,
): Partial<Record<AttendanceEventType, string[]>> {
  const events =
    lookup.todayEvents ?? (lookup.lastEvent ? [lookup.lastEvent] : []);
  const hours: Partial<Record<AttendanceEventType, string[]>> = {};
  for (const e of events) {
    (hours[e.eventType] ??= []).push(e.localTime);
  }
  return hours;
}

/** ¿Se puede registrar ese paso ahora? */
export function canRegisterStep(
  lookup: Pick<DayLookup, 'todayEvents' | 'lastEvent' | 'allowedTypes'>,
  type: AttendanceEventType,
): boolean {
  if (Array.isArray(lookup.allowedTypes)) {
    return lookup.allowedTypes.includes(type);
  }
  return !(type in stepsDoneToday(lookup));
}

/** ¿Hoy ya no queda nada por registrar? */
export function nothingLeftToday(
  lookup: Pick<DayLookup, 'todayEvents' | 'lastEvent' | 'allowedTypes'>,
): boolean {
  return ATTENDANCE_STEPS.every((step) => !canRegisterStep(lookup, step));
}

/**
 * El paso que se resalta: el que sugiere el servidor si se puede registrar;
 * si no, el primero que sí se pueda. null = ya no queda ninguno.
 */
export function highlightedStepOf(
  lookup: Pick<
    DayLookup,
    'todayEvents' | 'lastEvent' | 'allowedTypes' | 'suggestedType'
  >,
): AttendanceEventType | null {
  if (lookup.suggestedType && canRegisterStep(lookup, lookup.suggestedType)) {
    return lookup.suggestedType;
  }
  return ATTENDANCE_STEPS.find((step) => canRegisterStep(lookup, step)) ?? null;
}

/** Las horas de dos en dos por renglón: '10:02 a.m. · 2:30 p.m.'. */
export function hourRows(hours: readonly string[]): string[] {
  const rows: string[] = [];
  for (let i = 0; i < hours.length; i += 2) {
    rows.push(hours.slice(i, i + 2).join(' · '));
  }
  return rows;
}

/**
 * '30 min' · '1 h' · '1 h 05 min'; con tope, '30 de 60 min' (los dos en
 * minutos, para compararlos de un vistazo).
 */
export function mealMinutesLabel(
  minutes: number,
  limit?: number | null,
): string {
  const total = Math.max(0, Math.round(minutes));
  if (limit && limit > 0) return `${total} de ${Math.round(limit)} min`;
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest === 0
    ? `${hours} h`
    : `${hours} h ${String(rest).padStart(2, '0')} min`;
}

/**
 * 'Comida: 30 de 60 min': lo que lleva de comida hoy, para el botón del
 * regreso. null = nada que decir (API anterior o aún no cierra ninguna comida).
 */
export function mealCaption(
  lookup: Pick<
    DayLookup,
    'allowedTypes' | 'breakMinutes' | 'breakLimitMinutes'
  >,
): string | null {
  const minutes = lookup.breakMinutes;
  if (!splitMeals(lookup) || typeof minutes !== 'number' || !(minutes > 0)) {
    return null;
  }
  return `Comida: ${mealMinutesLabel(minutes, lookup.breakLimitMinutes)}`;
}

/**
 * Cómo va la comida después de una checada, para la confirmación: al regresar,
 * lo que lleva; al salir otra vez, lo que ya llevaba. null = nada que decir.
 */
export function mealDoneLine(
  event: Pick<AttendanceEventResponse, 'eventType' | 'breakMinutes'>,
  limit?: number | null,
): string | null {
  const minutes = event.breakMinutes;
  if (typeof minutes !== 'number' || !(minutes > 0)) return null;
  if (event.eventType === 'break_in') {
    return `Comida de hoy: ${mealMinutesLabel(minutes, limit)}`;
  }
  if (event.eventType === 'break_out') {
    return `Ya llevabas ${mealMinutesLabel(minutes, limit)} de comida`;
  }
  return null;
}

/**
 * Los 409 con los que el servidor dice "con lo ya checado hoy, ese paso no
 * va" (otra caja o el checador de tableta lo registró un momento antes): hay
 * que volver a leer el día para que los botones digan la verdad.
 */
export function isDayRuleCode(code: string | null | undefined): boolean {
  return (
    code === 'ATTENDANCE_ALREADY_REGISTERED_TODAY' ||
    code === 'ATTENDANCE_ON_BREAK' ||
    code === 'ATTENDANCE_NOT_ON_BREAK' ||
    code === 'ATTENDANCE_DAY_CLOSED'
  );
}

/**
 * Qué hacer cuando el servidor no reconoció el rostro.
 *  - `retake`: la foto no sirvió (no se ve un rostro): se toma otra.
 *  - si no, se pide el número, con el aviso (null = sin aviso).
 */
export function faceMiss(reason: AttendanceIdentifyMissReason | undefined): {
  retake: boolean;
  message: string | null;
} {
  switch (reason) {
    case 'no_face':
      return {
        retake: true,
        message:
          'No se ve ningún rostro en la foto. Acomódate dentro del óvalo, de frente y con luz, y vuelve a tomarla.',
      };
    case 'unsupported_image':
      return {
        retake: true,
        message: 'La foto no sirvió para reconocerte. Vuelve a tomarla.',
      };
    case 'ambiguous':
      return {
        retake: false,
        message:
          'Tu rostro se parece al de otro colaborador y no quisimos adivinar. Teclea tu número de empleado o el del checador anterior.',
      };
    case 'no_match':
      return {
        retake: false,
        message:
          'No te reconocimos por tu rostro (puede que tu expediente aún no tenga foto). Teclea tu número de empleado o el del checador anterior.',
      };
    case 'unavailable':
      return {
        retake: false,
        message:
          'No se pudo reconocer tu rostro en este momento. Teclea tu número de empleado o el del checador anterior.',
      };
    // 'disabled' (esta caja no reconoce rostros) y lo que no se conozca:
    // se pide el número sin más.
    default:
      return { retake: false, message: null };
  }
}

// ---------------------------------------------------------------------------
// 2.5.2: lo que faltaba para quedar como la app de las tabletas
// ---------------------------------------------------------------------------

/** Tope del número de empleado en el servidor. */
export const EMPLOYEE_NUMBER_MAX = 30;

/**
 * Lo que trae el código de barras de la credencial: el NÚMERO DE EMPLEADO (por
 * ejemplo EXT-0003 o NOI-436), el mismo que se puede teclear. Devuelve el
 * número listo para buscarse (recortado y en mayúsculas) o null si lo leído no
 * es un número de empleado (p. ej. el QR de la credencial, que lleva al sitio
 * web). Misma regla que la app (credential_code.dart).
 */
export function parseCredentialCode(raw: string | null | undefined): string | null {
  const text = (raw ?? '').trim().toUpperCase();
  if (!text || text.length > EMPLOYEE_NUMBER_MAX) return null;
  return /^[A-Z0-9._-]+$/.test(text) ? text : null;
}

/**
 * ¿Lo escribió el LECTOR de códigos de la caja? Un lector "teclea" todo de
 * golpe (pocos milisegundos entre teclas); una persona no. `gapsMs` son los
 * intervalos entre una tecla y la siguiente. Se piden al menos 4 caracteres
 * para no confundir dos teclas rápidas con un lector.
 */
export function looksLikeScan(gapsMs: readonly number[]): boolean {
  if (gapsMs.length < 3) return false;
  const slowest = Math.max(...gapsMs);
  const average = gapsMs.reduce((a, b) => a + b, 0) / gapsMs.length;
  return slowest <= 60 && average <= 35;
}

/** Cuántas fotos seguidas sin rostro se piden repetir antes de dejar pasar. */
export const FACE_RETRY_LIMIT = 3;

/**
 * Qué hacer con la foto según los rostros que vio el detector del equipo.
 *  - `faces` null: este equipo no puede revisarla → pasa (no se bloquea una
 *    caja por no tener detector).
 *  - 1 o más: pasa (atrás puede salir la fila).
 *  - 0: se pide repetir la foto. A diferencia de la tableta, a la tercera foto
 *    seguida sin rostro se deja pasar con aviso: el detector de Windows no es
 *    el de la tableta y una caja no se debe quedar sin poder checar.
 */
export function faceGate(
  faces: number | null,
  attemptsWithoutFace: number,
): 'pass' | 'retake' | 'pass_unseen' {
  if (faces === null || faces >= 1) return 'pass';
  return attemptsWithoutFace + 1 >= FACE_RETRY_LIMIT ? 'pass_unseen' : 'retake';
}

/** "1 rostro detectado" / "3 rostros detectados"; '' si no se revisó. */
export function facesLabel(faces: number | null): string {
  if (faces === null || faces < 1) return '';
  return faces === 1 ? '1 rostro detectado' : `${faces} rostros detectados`;
}

/** Decoración por temporada (misma regla que la app): Navidad del 1 de
 *  diciembre al 6 de enero. */
export type Season = 'christmas' | null;

export function seasonOn(day: Date): Season {
  const month = day.getMonth() + 1;
  if (month === 12) return 'christmas';
  if (month === 1 && day.getDate() <= 6) return 'christmas';
  return null;
}

/** Cómo se supo quién checa (lo guarda el servidor en la checada). */
export function identifiedByOf(flags: {
  byFace: boolean;
  byCredential: boolean;
}): 'face' | 'credential' | 'number' {
  if (flags.byFace) return 'face';
  return flags.byCredential ? 'credential' : 'number';
}

/**
 * ¿El servidor rechazó una checada SIN foto? Una computadora sin cámara manda
 * `noCamera` en vez de la foto; un servidor anterior a ese cambio contesta 400
 * (campo desconocido o "falta la foto"). Con foto, un 400 es otra cosa.
 */
export function withoutPhotoRejected(
  status: number | undefined,
  withoutPhoto: boolean,
): boolean {
  return withoutPhoto && status === 400;
}
