// Reglas del Checador de la caja (las mismas de la app de las tabletas):
// un paso por día con su hora a la vista, y qué hacer cuando el rostro no se
// reconoce. Puro (sin React) para poder probarlo.

import type {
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
