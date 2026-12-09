// Pausa de inventario para auditoría: el aviso naranja de la caja (2.6.0).
import { describe, expect, it } from 'vitest';
import {
  NO_INVENTORY_PAUSE,
  inventoryPauseSinceText,
  normalizeInventoryPause,
  sameInventoryPause,
} from './inventoryPause';

describe('normalizeInventoryPause', () => {
  it('acepta el estado del servidor', () => {
    expect(normalizeInventoryPause({ active: true, since: '2026-12-08T16:32:00.000Z' })).toEqual({
      active: true,
      since: '2026-12-08T16:32:00.000Z',
    });
    expect(normalizeInventoryPause({ active: true })).toEqual({ active: true, since: null });
    expect(normalizeInventoryPause({ active: true, since: 'no es fecha' })).toEqual({
      active: true,
      since: null,
    });
  });

  it('un servidor que no conoce la pausa, o cualquier cosa rara: sin pausa', () => {
    for (const raw of [undefined, null, 'true', 1, {}, { active: 'true' }, { active: false, since: 'x' }]) {
      expect(normalizeInventoryPause(raw)).toEqual(NO_INVENTORY_PAUSE);
    }
  });

  it('sabe si el estado cambió', () => {
    const a = { active: true, since: '2026-12-08T16:32:00.000Z' };
    expect(sameInventoryPause(a, { ...a })).toBe(true);
    expect(sameInventoryPause(a, NO_INVENTORY_PAUSE)).toBe(false);
    expect(sameInventoryPause(a, { active: true, since: null })).toBe(false);
  });
});

describe('inventoryPauseSinceText', () => {
  const now = new Date('2026-12-08T18:20:00.000Z'); // 12:20 p. m. hora Centro

  it('si empezó hoy dice la hora; si fue otro día, la fecha', () => {
    expect(inventoryPauseSinceText('2026-12-08T16:32:00.000Z', now)).toMatch(/^desde las 10:32\s?a\.\s?m\.$/);
    expect(inventoryPauseSinceText('2026-12-07T22:05:00.000Z', now)).toMatch(/^desde el 7 dic, 4:05\s?p\.\s?m\.$/);
  });

  it('usa la zona de la sucursal', () => {
    expect(inventoryPauseSinceText('2026-12-08T16:32:00.000Z', now, 'America/Tijuana')).toMatch(
      /^desde las 8:32\s?a\.\s?m\.$/,
    );
    // Zona inválida: cae a hora Centro en vez de fallar.
    expect(inventoryPauseSinceText('2026-12-08T16:32:00.000Z', now, 'No/Existe')).toMatch(/^desde las 10:32/);
  });

  it('sin fecha no inventa nada', () => {
    expect(inventoryPauseSinceText(null, now)).toBeNull();
    expect(inventoryPauseSinceText('no es fecha', now)).toBeNull();
  });
});
