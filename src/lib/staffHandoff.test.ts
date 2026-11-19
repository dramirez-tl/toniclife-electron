import { describe, expect, it } from 'vitest';
import {
  STAFF_HANDOFF_MAX_AGE_MS,
  buildStaffHandoff,
  parseStaffHandoff,
  staffHandoffVerdict,
  type StaffSessionSnapshot,
} from './staffHandoff';
import { STAFF_IDLE_TIMEOUT_MS, STAFF_IDLE_TIMEOUT_WORKDAY_MS } from './staffIdle';

// Relevo del modo staff a través de «Reiniciar y actualizar» (19-nov-2026): la sesión se
// conserva SOLO en ese reinicio, de un solo uso, por pocos minutos y sin alargarla.

const NOW = Date.UTC(2026, 10, 19, 23, 40, 0);
const MINUTE = 60_000;
const LICENSE = 'lic-terminal-1';
const BRANCH = { id: 'b-428', code: '428', name: 'MX INDIOS VERDES TL' };
const OTHER = { id: 'b-254', code: '254', name: 'Irapuato Alvaro Obregon TL' };

function session(over: Partial<StaffSessionSnapshot> = {}): StaffSessionSnapshot {
  return {
    user: { id: 'u-1', email: 'persona@ejemplo.com', fullName: 'Persona de Sistemas', roleCode: 'sistemas' },
    accessToken: 'token-de-acceso',
    refreshToken: 'token-de-refresco',
    branches: [BRANCH, OTHER],
    selectedBranch: BRANCH,
    lastActivityAt: NOW - 2 * MINUTE,
    ...over,
  };
}

describe('buildStaffHandoff', () => {
  it('guarda quién era, sus tokens, la sucursal que operaba y su último movimiento', () => {
    const h = buildStaffHandoff(session(), NOW, LICENSE);
    expect(h).toMatchObject({
      v: 1,
      savedAt: NOW,
      lastActivityAt: NOW - 2 * MINUTE,
      terminalLicenseId: LICENSE,
      accessToken: 'token-de-acceso',
      refreshToken: 'token-de-refresco',
      selectedBranch: BRANCH,
    });
    expect(h?.user.id).toBe('u-1');
    expect(h?.branches).toHaveLength(2);
  });

  it('sin modo staff abierto no hay nada que conservar', () => {
    expect(buildStaffHandoff(session({ user: null }), NOW, LICENSE)).toBeNull();
    expect(buildStaffHandoff(session({ accessToken: null }), NOW, LICENSE)).toBeNull();
    expect(buildStaffHandoff(session({ refreshToken: null }), NOW, LICENSE)).toBeNull();
  });

  it('con la cuenta puesta pero sin sucursal elegida tampoco (todavía no operaba)', () => {
    expect(buildStaffHandoff(session({ selectedBranch: null }), NOW, LICENSE)).toBeNull();
  });

  it('sin saber en qué terminal estamos no se guarda', () => {
    expect(buildStaffHandoff(session(), NOW, null)).toBeNull();
    expect(buildStaffHandoff(session(), NOW, '  ')).toBeNull();
  });
});

describe('parseStaffHandoff', () => {
  const good = buildStaffHandoff(session(), NOW, LICENSE)!;

  it('acepta lo que se guardó (pasa por JSON, como en el disco)', () => {
    expect(parseStaffHandoff(JSON.parse(JSON.stringify(good)))).toEqual(good);
  });

  it('rechaza basura, otra versión o campos que faltan', () => {
    expect(parseStaffHandoff(null)).toBeNull();
    expect(parseStaffHandoff('texto')).toBeNull();
    expect(parseStaffHandoff({})).toBeNull();
    expect(parseStaffHandoff({ ...good, v: 2 })).toBeNull();
    expect(parseStaffHandoff({ ...good, accessToken: '' })).toBeNull();
    expect(parseStaffHandoff({ ...good, refreshToken: undefined })).toBeNull();
    expect(parseStaffHandoff({ ...good, user: { email: 'x@y.z' } })).toBeNull();
    expect(parseStaffHandoff({ ...good, savedAt: 'ayer' })).toBeNull();
    expect(parseStaffHandoff({ ...good, selectedBranch: null })).toBeNull();
    expect(parseStaffHandoff({ ...good, branches: [{ id: 'x' }] })).toBeNull();
    expect(parseStaffHandoff({ ...good, terminalLicenseId: '' })).toBeNull();
  });
});

describe('staffHandoffVerdict', () => {
  const handoff = (over: Partial<StaffSessionSnapshot> = {}) => buildStaffHandoff(session(over), NOW, LICENSE)!;

  it('al volver un minuto después, en la misma terminal: se restaura', () => {
    expect(staffHandoffVerdict(handoff(), NOW + MINUTE, LICENSE)).toBe('ok');
  });

  it('caduca a los pocos minutos: abrir la app más tarde ya no restaura nada', () => {
    expect(staffHandoffVerdict(handoff(), NOW + STAFF_HANDOFF_MAX_AGE_MS, LICENSE)).toBe('ok');
    expect(staffHandoffVerdict(handoff(), NOW + STAFF_HANDOFF_MAX_AGE_MS + 1, LICENSE)).toBe('expired');
    expect(staffHandoffVerdict(handoff(), NOW + 24 * 60 * MINUTE, LICENSE)).toBe('expired');
  });

  it('solo vale en la terminal donde se guardó', () => {
    expect(staffHandoffVerdict(handoff(), NOW + MINUTE, 'otra-licencia')).toBe('other-terminal');
    expect(staffHandoffVerdict(handoff(), NOW + MINUTE, null)).toBe('other-terminal');
  });

  it('NO alarga la sesión: la inactividad cuenta desde antes de actualizar', () => {
    // Llevaba 14 minutos sin tocar nada; la actualización tardó 2: ya se habría cerrado sola.
    const h = handoff({ lastActivityAt: NOW - (STAFF_IDLE_TIMEOUT_MS - MINUTE) });
    expect(staffHandoffVerdict(h, NOW + 30_000, LICENSE)).toBe('ok');
    expect(staffHandoffVerdict(h, NOW + 2 * MINUTE, LICENSE)).toBe('idle');
  });

  it('Call Center conserva su jornada de inactividad, igual que sin actualizar', () => {
    const user = { id: 'u-2', email: 'cc@ejemplo.com', fullName: 'Agente', roleCode: 'call_center' };
    const h = handoff({ user, lastActivityAt: NOW - 3 * 60 * MINUTE });
    expect(staffHandoffVerdict(h, NOW + MINUTE, LICENSE)).toBe('ok');
    const old = handoff({ user, lastActivityAt: NOW - STAFF_IDLE_TIMEOUT_WORKDAY_MS });
    expect(staffHandoffVerdict(old, NOW + MINUTE, LICENSE)).toBe('idle');
  });

  it('un reloj que se movió un poco hacia atrás no la tira; uno muy desfasado sí', () => {
    expect(staffHandoffVerdict(handoff(), NOW - 30_000, LICENSE)).toBe('ok');
    expect(staffHandoffVerdict(handoff(), NOW - 5 * MINUTE, LICENSE)).toBe('expired');
  });
});
