// Checador de la caja: un paso por día con su hora, y qué pasa cuando el
// rostro no se reconoce (1-dic-2026, Sistemas: "la función que tiene el
// checador de la app, que también la tenga el Checador del POS").
import { describe, expect, it } from 'vitest';
import {
  FACE_RETRY_LIMIT,
  faceGate,
  facesLabel,
  identifiedByOf,
  looksLikeScan,
  parseCredentialCode,
  seasonOn,
  ATTENDANCE_STEPS,
  allStepsDone,
  faceMiss,
  highlightedStep,
  hour12,
  stepsDoneToday,
  withoutPhotoRejected,
} from './attendanceSteps';

describe('hour12', () => {
  it('pasa la hora local del servidor (24 h) a a.m. / p.m.', () => {
    expect(hour12('09:02:11')).toBe('9:02 a.m.');
    expect(hour12('00:05:00')).toBe('12:05 a.m.');
    expect(hour12('12:00:00')).toBe('12:00 p.m.');
    expect(hour12('18:34:59')).toBe('6:34 p.m.');
    expect(hour12('23:59')).toBe('11:59 p.m.');
  });

  it('sin hora legible no inventa una', () => {
    expect(hour12(undefined)).toBe('--:--');
    expect(hour12(null)).toBe('--:--');
    expect(hour12('')).toBe('--:--');
    expect(hour12('25:00:00')).toBe('--:--');
  });
});

describe('stepsDoneToday', () => {
  it('cada paso registrado hoy queda con su hora', () => {
    const done = stepsDoneToday({
      lastEvent: null,
      todayEvents: [
        { eventType: 'check_in', occurredAt: 'x', localTime: '09:03:00' },
        { eventType: 'break_out', occurredAt: 'x', localTime: '14:01:00' },
      ],
    });
    expect(done).toEqual({ check_in: '09:03:00', break_out: '14:01:00' });
    expect(allStepsDone(done)).toBe(false);
  });

  it('si hubiera dos del mismo tipo cuenta el primero', () => {
    const done = stepsDoneToday({
      lastEvent: null,
      todayEvents: [
        { eventType: 'check_in', occurredAt: 'x', localTime: '09:03:00' },
        { eventType: 'check_in', occurredAt: 'x', localTime: '09:40:00' },
      ],
    });
    expect(done.check_in).toBe('09:03:00');
  });

  it('con un servidor anterior (sin todayEvents) usa el último movimiento', () => {
    expect(
      stepsDoneToday({
        lastEvent: { eventType: 'check_in', occurredAt: 'x', localTime: '08:59:00' },
      }),
    ).toEqual({ check_in: '08:59:00' });
    expect(stepsDoneToday({ lastEvent: null })).toEqual({});
  });

  it('con los cuatro pasos ya no queda nada por registrar', () => {
    const done = stepsDoneToday({
      lastEvent: null,
      todayEvents: ATTENDANCE_STEPS.map((eventType, i) => ({
        eventType,
        occurredAt: 'x',
        localTime: `1${i}:00:00`,
      })),
    });
    expect(allStepsDone(done)).toBe(true);
    expect(highlightedStep('check_out', done)).toBeNull();
  });
});

describe('highlightedStep', () => {
  it('resalta el sugerido por el servidor si sigue pendiente', () => {
    expect(highlightedStep('break_out', { check_in: '09:00:00' })).toBe('break_out');
  });

  it('si el sugerido ya está registrado, resalta el primero pendiente', () => {
    expect(highlightedStep('check_in', { check_in: '09:00:00' })).toBe('break_out');
    expect(highlightedStep(undefined, {})).toBe('check_in');
  });
});

describe('faceMiss', () => {
  it('sin rostro en la foto se toma otra (no se pide número todavía)', () => {
    expect(faceMiss('no_face').retake).toBe(true);
    expect(faceMiss('unsupported_image').retake).toBe(true);
  });

  it('si no lo reconoce, pide el número y dice que sirve el del checador anterior', () => {
    for (const reason of ['no_match', 'ambiguous', 'unavailable'] as const) {
      const r = faceMiss(reason);
      expect(r.retake).toBe(false);
      expect(r.message).toContain('checador anterior');
    }
  });

  it('con el reconocimiento apagado en esa caja pide el número sin aviso', () => {
    expect(faceMiss('disabled')).toEqual({ retake: false, message: null });
    expect(faceMiss(undefined)).toEqual({ retake: false, message: null });
  });
});

describe('credencial leída con el lector de la caja', () => {
  it('el código de barras trae el número de empleado', () => {
    expect(parseCredentialCode('EXT-0003')).toBe('EXT-0003');
    expect(parseCredentialCode('  noi-436 ')).toBe('NOI-436');
    expect(parseCredentialCode('1234')).toBe('1234');
    expect(parseCredentialCode('EMP-589E35B7')).toBe('EMP-589E35B7');
  });

  it('lo que no es un número de empleado se descarta', () => {
    // El QR de la credencial lleva al sitio web.
    expect(parseCredentialCode('https://www.toniclife.com/c/abc')).toBeNull();
    expect(parseCredentialCode('')).toBeNull();
    expect(parseCredentialCode('   ')).toBeNull();
    expect(parseCredentialCode(null)).toBeNull();
    expect(parseCredentialCode('con espacios 12')).toBeNull();
    expect(parseCredentialCode('X'.repeat(31))).toBeNull();
  });

  it('distingue al lector (todo de golpe) de una persona tecleando', () => {
    // Un lector: 8 caracteres con 5-15 ms entre teclas.
    expect(looksLikeScan([8, 12, 9, 7, 15, 10, 6])).toBe(true);
    // Una persona rápida: 120-200 ms.
    expect(looksLikeScan([140, 180, 120, 200])).toBe(false);
    // Dos o tres teclas rápidas no bastan.
    expect(looksLikeScan([10, 12])).toBe(false);
    expect(looksLikeScan([])).toBe(false);
    // Una pausa larga en medio = no es un lector.
    expect(looksLikeScan([10, 10, 400, 10, 10])).toBe(false);
  });

  it('dice cómo se supo quién es', () => {
    expect(identifiedByOf({ byFace: true, byCredential: false })).toBe('face');
    expect(identifiedByOf({ byFace: false, byCredential: true })).toBe('credential');
    expect(identifiedByOf({ byFace: false, byCredential: false })).toBe('number');
  });

  it('una checada sin foto rechazada con 400 = el servidor aún no la acepta', () => {
    expect(withoutPhotoRejected(400, true)).toBe(true);
    // Con foto, un 400 es otro problema y se muestra lo que diga el servidor.
    expect(withoutPhotoRejected(400, false)).toBe(false);
    // Ya registrado hoy (409), sin red (sin estado)...
    expect(withoutPhotoRejected(409, true)).toBe(false);
    expect(withoutPhotoRejected(undefined, true)).toBe(false);
  });
});

describe('la foto debe traer un rostro', () => {
  it('con un rostro o más pasa, y dice cuántos vio', () => {
    expect(faceGate(1, 0)).toBe('pass');
    expect(faceGate(3, 2)).toBe('pass');
    expect(facesLabel(1)).toBe('1 rostro detectado');
    expect(facesLabel(3)).toBe('3 rostros detectados');
  });

  it('sin rostro se pide repetir; a la tercera seguida pasa con aviso', () => {
    expect(FACE_RETRY_LIMIT).toBe(3);
    expect(faceGate(0, 0)).toBe('retake');
    expect(faceGate(0, 1)).toBe('retake');
    expect(faceGate(0, 2)).toBe('pass_unseen');
  });

  it('si el equipo no puede revisar la foto, no se bloquea la caja', () => {
    expect(faceGate(null, 0)).toBe('pass');
    expect(facesLabel(null)).toBe('');
    expect(facesLabel(0)).toBe('');
  });
});

describe('decoración por temporada', () => {
  it('Navidad va del 1 de diciembre al 6 de enero', () => {
    expect(seasonOn(new Date(2026, 11, 1))).toBe('christmas');
    expect(seasonOn(new Date(2026, 11, 25))).toBe('christmas');
    expect(seasonOn(new Date(2027, 0, 6))).toBe('christmas');
    expect(seasonOn(new Date(2027, 0, 7))).toBeNull();
    expect(seasonOn(new Date(2026, 10, 30))).toBeNull();
    expect(seasonOn(new Date(2026, 5, 15))).toBeNull();
  });
});
