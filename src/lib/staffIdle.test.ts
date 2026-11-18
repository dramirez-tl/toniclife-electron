import { describe, expect, it } from 'vitest';

import {
  STAFF_IDLE_TIMEOUT_MS,
  STAFF_IDLE_TIMEOUT_WORKDAY_MS,
  STAFF_WORKDAY_IDLE_ROLES,
  isStaffIdle,
  staffIdleLabel,
  staffIdleTimeoutMs,
} from './staffIdle';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 10, 18, 15, 0, 0);

describe('cierre del modo staff por inactividad', () => {
  it('Call Center tiene una jornada (10 horas); es el único rol con ese plazo', () => {
    expect(STAFF_WORKDAY_IDLE_ROLES).toEqual(['call_center']);
    expect(STAFF_IDLE_TIMEOUT_WORKDAY_MS).toBe(10 * HOUR);
    expect(staffIdleTimeoutMs('call_center')).toBe(10 * HOUR);
    expect(staffIdleTimeoutMs(' Call_Center ')).toBe(10 * HOUR);
  });

  it('los demás roles siguen en 15 minutos (la caja de sucursal es compartida)', () => {
    expect(STAFF_IDLE_TIMEOUT_MS).toBe(15 * MIN);
    for (const role of ['operaciones', 'cedeas', 'super_admin', 'administrador', 'almacen', 'callcenter']) {
      expect(staffIdleTimeoutMs(role)).toBe(15 * MIN);
    }
  });

  it('sin rol conocido aplica el plazo corto', () => {
    expect(staffIdleTimeoutMs(undefined)).toBe(15 * MIN);
    expect(staffIdleTimeoutMs(null)).toBe(15 * MIN);
    expect(staffIdleTimeoutMs('')).toBe(15 * MIN);
  });

  it('un agente de Call Center que deja la caja 20 minutos, una comida o toda la tarde sigue dentro', () => {
    expect(isStaffIdle(T0, T0 + 20 * MIN, 'call_center')).toBe(false);
    expect(isStaffIdle(T0, T0 + 2 * HOUR, 'call_center')).toBe(false);
    expect(isStaffIdle(T0, T0 + 10 * HOUR, 'call_center')).toBe(false);
  });

  it('pasada la jornada sin uso (de un día para otro) sí se cierra', () => {
    expect(isStaffIdle(T0, T0 + 10 * HOUR + 1, 'call_center')).toBe(true);
    expect(isStaffIdle(T0, T0 + 15 * HOUR, 'call_center')).toBe(true);
  });

  it('otro rol se cierra pasados los 15 minutos, no antes', () => {
    expect(isStaffIdle(T0, T0 + 14 * MIN, 'operaciones')).toBe(false);
    expect(isStaffIdle(T0, T0 + 15 * MIN, 'operaciones')).toBe(false);
    expect(isStaffIdle(T0, T0 + 15 * MIN + 1, 'operaciones')).toBe(true);
    expect(isStaffIdle(T0, T0 + 20 * MIN, undefined)).toBe(true);
  });

  it('un reloj que se atrasó o un dato ilegible no cierra la sesión', () => {
    expect(isStaffIdle(T0, T0 - 3 * HOUR, 'operaciones')).toBe(false);
    expect(isStaffIdle(Number.NaN, T0, 'operaciones')).toBe(false);
    expect(isStaffIdle(T0, Number.NaN, 'call_center')).toBe(false);
  });

  it('dice el plazo en palabras', () => {
    expect(staffIdleLabel('call_center')).toBe('10 horas');
    expect(staffIdleLabel('operaciones')).toBe('15 minutos');
    expect(staffIdleLabel(undefined)).toBe('15 minutos');
  });
});
