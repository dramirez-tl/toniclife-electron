// Candado de la caja por la factura global del día anterior (Operaciones,
// 8-dic-2026: a las 11 am la caja no avanza hasta facturar el día anterior o
// dejar por escrito por qué no se va a hacer).
import { describe, expect, it } from 'vitest';
import {
  gateBlocks,
  gateCannotEmitReason,
  gateDayOfText,
  gateDayShort,
  gateDayText,
  gatePollMs,
  gateWarns,
  waiverFormProblems,
  type GlobalGate,
  type GlobalGateDay,
} from './globalGate';

const DAY: GlobalGateDay = {
  localDate: '2026-12-07',
  status: 'ready',
  blockReason: null,
  total: 5911.8,
  ticketCount: 9,
  canEmitFromPos: true,
};

const gate = (over: Partial<GlobalGate> = {}): GlobalGate => ({
  enabled: true,
  hour: '11:00',
  localDate: '2026-12-08',
  localTime: '11:05',
  locked: true,
  warn: false,
  day: DAY,
  waiver: null,
  ...over,
});

describe('gateBlocks / gateWarns', () => {
  it('bloquea solo con el candado encendido, pasada la hora y con día pendiente', () => {
    expect(gateBlocks(gate())).toBe(true);
    expect(gateBlocks(gate({ locked: false, warn: true }))).toBe(false);
    expect(gateBlocks(gate({ enabled: false }))).toBe(false);
    expect(gateBlocks(gate({ day: null }))).toBe(false);
  });

  it('sin respuesta del servidor (ruta inexistente, sin red) NO bloquea ni avisa', () => {
    expect(gateBlocks(null)).toBe(false);
    expect(gateBlocks(undefined)).toBe(false);
    expect(gateWarns(undefined)).toBe(false);
  });

  it('avisa antes de la hora; ya bloqueado deja de ser aviso', () => {
    expect(gateWarns(gate({ locked: false, warn: true }))).toBe(true);
    expect(gateWarns(gate())).toBe(false);
    expect(gateWarns(gate({ locked: false, warn: false }))).toBe(false);
  });
});

describe('cómo se nombra el día pendiente', () => {
  it('si fue ayer lo dice; si no (fin de semana), da la fecha', () => {
    expect(gateDayText('2026-12-07', '2026-12-08')).toBe('ayer, lunes 7 de diciembre');
    expect(gateDayText('2026-12-05', '2026-12-07')).toBe('el sábado 5 de diciembre');
    expect(gateDayShort('2026-12-07', '2026-12-08')).toBe('de ayer');
    expect(gateDayShort('2026-12-05', '2026-12-07')).toBe('del sábado 5 de diciembre');
    // Cambio de mes y de año.
    expect(gateDayText('2026-12-31', '2027-01-01')).toBe('ayer, jueves 31 de diciembre');
    expect(gateDayText('no es fecha', '2026-12-08')).toBe('no es fecha');
    // Dentro de una frase: «la factura global de ayer…» / «…del sábado…» (nunca «de el»).
    expect(gateDayOfText('2026-12-07', '2026-12-08')).toBe('de ayer, lunes 7 de diciembre');
    expect(gateDayOfText('2026-12-05', '2026-12-07')).toBe('del sábado 5 de diciembre');
  });
});

describe('gateCannotEmitReason', () => {
  it('un día listo con la facturación encendida: la caja puede emitir', () => {
    expect(gateCannotEmitReason(DAY, true)).toBeNull();
  });

  it('con la facturación de la caja apagada no puede, aunque el día esté listo', () => {
    expect(gateCannotEmitReason(DAY, false)).toMatch(/facturación apagada/);
  });

  it('dice quién lo resuelve según el motivo', () => {
    const blocked = (blockReason: string | null, status = 'blocked') =>
      gateCannotEmitReason({ ...DAY, status, blockReason, canEmitFromPos: false }, true);
    expect(blocked('tickets')).toMatch(/Contabilidad/);
    expect(blocked('stale_error')).toMatch(/Contabilidad lo revisa/);
    expect(blocked('terminals_off')).toMatch(/Sistemas/);
    expect(blocked('attempt_in_progress')).toMatch(/se está generando/);
    expect(blocked(null, 'pending_reissue')).toMatch(/reexpide Contabilidad/);
    // Listo pero solo queda «Por definir» (99).
    expect(blocked(null, 'ready')).toMatch(/Por definir/);
  });
});

describe('waiverFormProblems', () => {
  it('pide motivo de al menos 10 letras y el nombre', () => {
    expect(waiverFormProblems('', '')).toEqual({
      reason: 'Escribe el motivo (al menos 10 letras).',
      name: 'Escribe tu nombre.',
    });
    expect(waiverFormProblems('   corto   ', 'Ana')).toEqual({
      reason: 'Escribe el motivo (al menos 10 letras).',
      name: null,
    });
    expect(waiverFormProblems('Venta a gobierno: se factura aparte', '  Cajera de ejemplo ')).toEqual({
      reason: null,
      name: null,
    });
    expect(waiverFormProblems('x'.repeat(501), 'n'.repeat(81))).toEqual({
      reason: 'El motivo no puede pasar de 500 letras.',
      name: 'El nombre no puede pasar de 80 letras.',
    });
  });
});

describe('gatePollMs', () => {
  it('pregunta seguido cuando bloquea o avisa y espaciado cuando no hay nada', () => {
    expect(gatePollMs(gate())).toBe(60_000);
    expect(gatePollMs(gate({ locked: false, warn: true }))).toBe(120_000);
    expect(gatePollMs(gate({ locked: false, warn: false, day: null }))).toBe(900_000);
    expect(gatePollMs(gate({ enabled: false }))).toBe(600_000);
    expect(gatePollMs(undefined)).toBe(300_000);
  });
});
