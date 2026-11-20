import { describe, expect, it } from 'vitest';

import type { GlobalDayStatusRow } from '@/types/pos';

import {
  GLOBAL_CARD_COLLAPSED_KEY,
  globalDaySummary,
  readGlobalCardCollapsed,
  saveGlobalCardCollapsed,
} from './globalDayCollapse';

const fmt = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function row(over: Partial<GlobalDayStatusRow>): GlobalDayStatusRow {
  return {
    localDate: '2026-11-19',
    status: 'ready',
    invoiceId: null,
    providerStatus: null,
    providerFolio: null,
    ticketCount: 22,
    total: 21833,
    blockers: 0,
    blockReason: null,
    lateEmission: false,
    uncoveredCount: 0,
    uncoveredTotal: 0,
    ...over,
  };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe('tarjeta de factura global plegada: qué dice el renglón', () => {
  it('lista para emitir: dice cuánto falta, en tono de atención', () => {
    expect(globalDaySummary(row({}), false, fmt)).toEqual({
      text: 'Por emitir · $21,833.00',
      tone: 'warn',
    });
  });

  it('con una forma de pago ya emitida, lo que falta es la suma de las pendientes', () => {
    const partial = row({
      emittedForms: [
        {
          paymentForm: '01',
          invoiceId: 'inv-1',
          providerStatus: 'active',
          folioDisplay: 'G-100',
          satUuid: null,
          ticketCount: 20,
          total: 18291,
        },
      ],
      pendingForms: [{ paymentForm: '28', ticketCount: 2, total: 3542 }],
    });
    expect(globalDaySummary(partial, false, fmt).text).toBe('Por emitir · $3,542.00');
  });

  it('suma varias formas pendientes aunque el total llegue como texto', () => {
    const forms = row({
      pendingForms: [
        { paymentForm: '01', ticketCount: 20, total: '18291.00' as unknown as number },
        { paymentForm: '28', ticketCount: 2, total: '3542.00' as unknown as number },
      ],
    });
    expect(globalDaySummary(forms, false, fmt).text).toBe('Por emitir · $21,833.00');
  });

  it('emitida completa: en verde con el total', () => {
    expect(
      globalDaySummary(row({ status: 'emitted', providerFolio: 'G-100' }), false, fmt),
    ).toEqual({ text: 'Emitida · $21,833.00', tone: 'ok' });
  });

  it('emitida pero con ventas fuera: avisa cuántas faltan', () => {
    expect(
      globalDaySummary(row({ status: 'emitted', uncoveredCount: 1, uncoveredTotal: 51 }), false, fmt),
    ).toEqual({ text: 'Emitida · faltan 1 venta', tone: 'warn' });
    expect(
      globalDaySummary(row({ status: 'emitted', uncoveredCount: 3 }), false, fmt).text,
    ).toBe('Emitida · faltan 3 ventas');
  });

  it('timbrándose en segundo plano y error del último intento no se confunden', () => {
    const busy = row({ status: 'blocked', blockReason: 'attempt_in_progress', providerStatus: 'pending' });
    const failed = row({ status: 'blocked', blockReason: 'attempt_in_progress', providerStatus: 'error' });
    expect(globalDaySummary(busy, false, fmt)).toEqual({ text: 'Generando…', tone: 'busy' });
    expect(globalDaySummary(failed, false, fmt)).toEqual({ text: 'Error al timbrar', tone: 'error' });
  });

  it('bloqueada por otro motivo y pendiente de reexpedir piden atención', () => {
    expect(
      globalDaySummary(row({ status: 'blocked', blockReason: 'tickets' }), false, fmt),
    ).toEqual({ text: 'Bloqueada', tone: 'warn' });
    expect(globalDaySummary(row({ status: 'pending_reissue' }), false, fmt)).toEqual({
      text: 'Por reexpedir',
      tone: 'warn',
    });
  });

  it('los estados sin nada que hacer van en gris', () => {
    const texts = (['open', 'cancelled', 'no_sales', 'not_eligible'] as const).map((status) =>
      globalDaySummary(row({ status }), false, fmt),
    );
    expect(texts).toEqual([
      { text: 'Aún no se emite', tone: 'muted' },
      { text: 'Cancelada', tone: 'muted' },
      { text: 'Sin ventas', tone: 'muted' },
      { text: 'No aplica', tone: 'muted' },
    ]);
  });

  it('mientras consulta o sin respuesta del día', () => {
    expect(globalDaySummary(undefined, true, fmt)).toEqual({ text: 'Consultando...', tone: 'muted' });
    expect(globalDaySummary(row({}), true, fmt).text).toBe('Consultando...');
    expect(globalDaySummary(undefined, false, fmt)).toEqual({ text: 'Sin información', tone: 'muted' });
  });

  it('un estado que este POS todavía no conoce se muestra tal cual, sin tronar', () => {
    const unknown = row({ status: 'en_revision' as GlobalDayStatusRow['status'] });
    expect(globalDaySummary(unknown, false, fmt)).toEqual({ text: 'en_revision', tone: 'muted' });
  });

  it('el renglón es corto: cabe junto al título en el panel angosto', () => {
    const worst = [
      globalDaySummary(row({ total: 1234567.89 }), false, fmt),
      globalDaySummary(row({ status: 'emitted', total: 1234567.89 }), false, fmt),
      globalDaySummary(row({ status: 'emitted', uncoveredCount: 120 }), false, fmt),
    ];
    for (const s of worst) expect(s.text.length).toBeLessThanOrEqual(28);
  });
});

describe('tarjeta de factura global plegada: se recuerda en el equipo', () => {
  it('sin preferencia guardada arranca abierta (como siempre)', () => {
    expect(readGlobalCardCollapsed(memoryStorage())).toBe(false);
  });

  it('guarda y lee la preferencia', () => {
    const storage = memoryStorage();
    saveGlobalCardCollapsed(true, storage);
    expect(storage.data.get(GLOBAL_CARD_COLLAPSED_KEY)).toBe('1');
    expect(readGlobalCardCollapsed(storage)).toBe(true);
    saveGlobalCardCollapsed(false, storage);
    expect(storage.data.get(GLOBAL_CARD_COLLAPSED_KEY)).toBe('0');
    expect(readGlobalCardCollapsed(storage)).toBe(false);
  });

  it('no comparte llave con el panel de ventas plegado', () => {
    expect(GLOBAL_CARD_COLLAPSED_KEY).not.toBe('pos.recentSales.collapsed');
    expect(readGlobalCardCollapsed(memoryStorage({ 'pos.recentSales.collapsed': '1' }))).toBe(false);
  });

  it('sin almacenamiento o si falla, no truena: abierta y sin recordar', () => {
    const broken = {
      getItem: () => {
        throw new Error('bloqueado');
      },
      setItem: () => {
        throw new Error('bloqueado');
      },
    };
    expect(readGlobalCardCollapsed(null)).toBe(false);
    expect(readGlobalCardCollapsed(broken)).toBe(false);
    expect(() => saveGlobalCardCollapsed(true, null)).not.toThrow();
    expect(() => saveGlobalCardCollapsed(true, broken)).not.toThrow();
  });
});
