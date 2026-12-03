// Checador de la caja: la comida en varias salidas (2.5.4, 3-dic-2026).
// Sistemas (Diego): "el tiempo de la comida puede repartirse y acumularse en el
// mismo día en una o varias salidas… que se vean en los mismos botones la hora
// de la primer salida a comer y el de regreso, y en ese mismo botón la de la
// segunda salida, y si se puede el acumulado, para seguir manteniendo los 4
// botones". La regla la pone el servidor (`allowedTypes`); aquí, cómo se enseña.
import { describe, expect, it } from 'vitest';
import type {
  AttendanceEventType,
  AttendanceLookupResponse,
} from '@/types/pos';
import {
  canRegisterStep,
  highlightedStepOf,
  hourRows,
  isDayRuleCode,
  mealCaption,
  mealDoneLine,
  mealMinutesLabel,
  nothingLeftToday,
  splitMeals,
  stepHoursToday,
} from './attendanceSteps';

type Day = Pick<
  AttendanceLookupResponse,
  | 'todayEvents'
  | 'lastEvent'
  | 'allowedTypes'
  | 'suggestedType'
  | 'breakMinutes'
  | 'breakLimitMinutes'
>;

const mark = (eventType: AttendanceEventType, localTime: string) => ({
  eventType,
  localTime,
  occurredAt: `2026-12-03T${localTime}Z`,
});

function day(
  marks: [AttendanceEventType, string][],
  extra: Partial<Day> = {},
): Day {
  const events = marks.map(([type, time]) => mark(type, time));
  return {
    todayEvents: events,
    lastEvent: events.length ? events[events.length - 1] : null,
    suggestedType: 'check_in',
    ...extra,
  };
}

const MORNING: [AttendanceEventType, string][] = [
  ['check_in', '08:00:00'],
  ['break_out', '10:02:00'],
  ['break_in', '10:31:00'],
];

/** Ya tomó su comida de la mañana y regresó. */
const afterMorningMeal = day(MORNING, {
  allowedTypes: ['break_out', 'check_out'],
  suggestedType: 'check_out',
  breakMinutes: 29,
  breakLimitMinutes: 60,
});

/** Salió a comer por segunda vez y todavía no regresa. */
const outAgain = day([...MORNING, ['break_out', '14:30:00']], {
  allowedTypes: ['break_in', 'check_out'],
  suggestedType: 'break_in',
  breakMinutes: 29,
  breakLimitMinutes: 60,
});

describe('las horas de cada paso', () => {
  it('cada botón trae TODAS sus horas de hoy, en orden', () => {
    expect(stepHoursToday(outAgain)).toEqual({
      check_in: ['08:00:00'],
      break_out: ['10:02:00', '14:30:00'],
      break_in: ['10:31:00'],
    });
  });

  it('sin checadas no hay horas; con un API anterior, solo la última', () => {
    expect(stepHoursToday(day([]))).toEqual({});
    expect(
      stepHoursToday({ lastEvent: mark('check_in', '09:00:00') }),
    ).toEqual({ check_in: ['09:00:00'] });
  });

  it('van de dos en dos por renglón', () => {
    expect(hourRows([])).toEqual([]);
    expect(hourRows(['10:02 a.m.'])).toEqual(['10:02 a.m.']);
    expect(hourRows(['10:02 a.m.', '2:30 p.m.'])).toEqual([
      '10:02 a.m. · 2:30 p.m.',
    ]);
    expect(hourRows(['10:02 a.m.', '12:15 p.m.', '4:40 p.m.'])).toEqual([
      '10:02 a.m. · 12:15 p.m.',
      '4:40 p.m.',
    ]);
  });
});

describe('qué botones están encendidos', () => {
  it('después de la primera comida: se puede volver a salir a comer o dar la salida', () => {
    expect(splitMeals(afterMorningMeal)).toBe(true);
    expect(canRegisterStep(afterMorningMeal, 'check_in')).toBe(false);
    expect(canRegisterStep(afterMorningMeal, 'break_out')).toBe(true);
    expect(canRegisterStep(afterMorningMeal, 'break_in')).toBe(false);
    expect(canRegisterStep(afterMorningMeal, 'check_out')).toBe(true);
    expect(nothingLeftToday(afterMorningMeal)).toBe(false);
    expect(highlightedStepOf(afterMorningMeal)).toBe('check_out');
  });

  it('fuera comiendo: el regreso (o la salida del día), y se resalta el regreso', () => {
    expect(canRegisterStep(outAgain, 'break_out')).toBe(false);
    expect(canRegisterStep(outAgain, 'break_in')).toBe(true);
    expect(highlightedStepOf(outAgain)).toBe('break_in');
  });

  it('con la salida del día ya no queda nada, aunque no haya registrado comida', () => {
    const closed = day(
      [
        ['check_in', '08:00:00'],
        ['check_out', '18:00:00'],
      ],
      { allowedTypes: [] },
    );
    expect(nothingLeftToday(closed)).toBe(true);
    expect(highlightedStepOf(closed)).toBeNull();
    for (const step of ['break_out', 'break_in'] as const) {
      expect(canRegisterStep(closed, step)).toBe(false);
    }
  });

  it('apretó «Salida» por error: el servidor todavía deja registrar su comida, una vez', () => {
    // Decisión de Diego (3-dic-2026): se acepta una vez, como antes; RRHH corrige la salida.
    const mistaken = day(
      [
        ['check_in', '08:00:00'],
        ['check_out', '14:01:00'],
      ],
      { allowedTypes: ['break_out', 'break_in'] },
    );
    expect(nothingLeftToday(mistaken)).toBe(false);
    expect(canRegisterStep(mistaken, 'check_in')).toBe(false);
    expect(canRegisterStep(mistaken, 'break_out')).toBe(true);
    expect(canRegisterStep(mistaken, 'break_in')).toBe(true);
    expect(canRegisterStep(mistaken, 'check_out')).toBe(false);
    expect(stepHoursToday(mistaken).check_out).toEqual(['14:01:00']);
  });

  it('si el sugerido no se puede registrar, se resalta el primero que sí', () => {
    const odd = day(MORNING, {
      allowedTypes: ['break_out', 'check_out'],
      suggestedType: 'break_in',
    });
    expect(highlightedStepOf(odd)).toBe('break_out');
  });

  it('con un servidor que aún no reparte la comida: cada paso una vez, como antes', () => {
    const old = day(MORNING, { suggestedType: 'check_out' });
    expect(splitMeals(old)).toBe(false);
    expect(canRegisterStep(old, 'break_out')).toBe(false);
    expect(canRegisterStep(old, 'break_in')).toBe(false);
    expect(canRegisterStep(old, 'check_out')).toBe(true);
    expect(highlightedStepOf(old)).toBe('check_out');
    expect(nothingLeftToday(old)).toBe(false);
    expect(
      nothingLeftToday(day([...MORNING, ['check_out', '18:00:00']])),
    ).toBe(true);
    expect(mealCaption(old)).toBeNull();
  });
});

describe('lo que lleva de comida', () => {
  it('el tiempo en palabras; con tope, los dos en minutos', () => {
    expect(mealMinutesLabel(30)).toBe('30 min');
    expect(mealMinutesLabel(60)).toBe('1 h');
    expect(mealMinutesLabel(65)).toBe('1 h 05 min');
    expect(mealMinutesLabel(30, 60)).toBe('30 de 60 min');
    expect(mealMinutesLabel(75, 60)).toBe('75 de 60 min');
    expect(mealMinutesLabel(30, null)).toBe('30 min');
    expect(mealMinutesLabel(30, 0)).toBe('30 min');
  });

  it('va en el botón del regreso cuando ya cerró alguna comida', () => {
    expect(mealCaption(afterMorningMeal)).toBe('Comida: 29 de 60 min');
    expect(
      mealCaption({ ...afterMorningMeal, breakLimitMinutes: null }),
    ).toBe('Comida: 29 min');
    // Todavía no cierra ninguna: nada que decir.
    expect(mealCaption({ ...afterMorningMeal, breakMinutes: 0 })).toBeNull();
    expect(
      mealCaption({ ...afterMorningMeal, breakMinutes: undefined }),
    ).toBeNull();
  });

  it('la confirmación dice cómo quedó: al regresar, lo que lleva; al salir otra vez, lo que llevaba', () => {
    expect(mealDoneLine({ eventType: 'break_in', breakMinutes: 60 }, 60)).toBe(
      'Comida de hoy: 60 de 60 min',
    );
    expect(mealDoneLine({ eventType: 'break_out', breakMinutes: 29 }, 60)).toBe(
      'Ya llevabas 29 de 60 min de comida',
    );
    expect(mealDoneLine({ eventType: 'break_in', breakMinutes: 65 })).toBe(
      'Comida de hoy: 1 h 05 min',
    );
    // Primera salida del día, entrada o salida, o un servidor que no lo manda.
    expect(
      mealDoneLine({ eventType: 'break_out', breakMinutes: 0 }, 60),
    ).toBeNull();
    expect(
      mealDoneLine({ eventType: 'check_out', breakMinutes: 60 }, 60),
    ).toBeNull();
    expect(mealDoneLine({ eventType: 'break_in' }, 60)).toBeNull();
  });
});

describe('rechazos del servidor por las reglas del día', () => {
  it('los cuatro piden volver a leer el día', () => {
    for (const code of [
      'ATTENDANCE_ALREADY_REGISTERED_TODAY',
      'ATTENDANCE_ON_BREAK',
      'ATTENDANCE_NOT_ON_BREAK',
      'ATTENDANCE_DAY_CLOSED',
    ]) {
      expect(isDayRuleCode(code)).toBe(true);
    }
    expect(isDayRuleCode('OTRO')).toBe(false);
    expect(isDayRuleCode(null)).toBe(false);
    expect(isDayRuleCode(undefined)).toBe(false);
  });
});
