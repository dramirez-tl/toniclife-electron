// "Que se redondeen los decimales para que sean sin centavos" (Sistemas,
// 30-dic-2026). Un "% de descuento" con `config.priceRounding` deja el precio
// final de cada pieza sin centavos: 'nearest' al peso más cercano (la mitad
// sube), 'down' quitando los centavos. Es el nivel 3 del motor: la caja lo
// declara al cobrar y el servidor valúa la venta con esa misma regla, así que
// el total del carrito y el del servidor son el mismo número.

import { beforeEach, describe, expect, it } from 'vitest';
import type { QuickProduct } from '@/types/pos';
import {
  SEASONAL_ENGINE_LEVEL,
  applySeasonalPromotions,
  normalizeSeasonalPromoConfig,
  percentOffUnitDiscount,
  type SeasonalEngineLine,
  type SeasonalPromotionDef,
} from '@/lib/seasonalPromotions';
import { nowLocalIso } from '@/lib/date';
import { usePosCartStore, type SeasonalContext } from './pos-cart.store';

const TZ = 'America/Mexico_City';

/** Ventana que SIEMPRE incluye el "ahora" local (el motor compara texto). */
function window(): { startsAt: string; endsAt: string } {
  const y = Number(nowLocalIso(TZ).slice(0, 4));
  return { startsAt: `${y - 1}-01-01T00:00:00`, endsAt: `${y + 1}-12-31T23:59:59` };
}

function promo(over: Partial<SeasonalPromotionDef> = {}): SeasonalPromotionDef {
  return {
    id: 'promo-20',
    code: 'FINDEANO-20',
    name: 'Fin de año 20 %',
    type: 'percent_off',
    config: { percent: 20, priceRounding: 'nearest' },
    seasonId: 'season',
    seasonCode: 'FINDEANO2026',
    seasonName: 'Especial de fin de año',
    channels: ['pos', 'online'],
    countryCodes: ['MX', 'FN', 'US'],
    ...window(),
    priority: 0,
    maxPerSale: null,
    pointsMode: 'keep',
    excludesKitBonus: false,
    eligibleProductIds: ['mgo', 'donna', 'energy'],
    gifts: [],
    ...over,
  };
}

const line = (productId: string, quantity: number, unitPrice: number, unitPoints = 100): SeasonalEngineLine => ({
  key: productId,
  productId,
  quantity,
  unitPrice,
  unitPoints,
  unitBusinessValue: unitPoints,
});

const MX = { channel: 'pos' as const, countryCode: 'MX', nowLocal: nowLocalIso(TZ) };
const US = { ...MX, countryCode: 'US' };

/** Precio final de una pieza: lo que paga el cliente por ella. */
const finalPrice = (price: number, percent: number, rounding?: 'nearest' | 'down' | null) =>
  Math.round((price - percentOffUnitDiscount(price, percent, rounding)) * 100) / 100;

describe('motor: precio sin centavos (misma regla que el API)', () => {
  it('esta caja declara el nivel 3 del motor', () => {
    expect(SEASONAL_ENGINE_LEVEL).toBe(3);
  });

  it('sin la regla, el porcentaje exacto con centavos', () => {
    expect(finalPrice(631, 20)).toBe(504.8);
    expect(finalPrice(313, 20, null)).toBe(250.4);
  });

  it("'nearest': al peso más cercano, la mitad sube", () => {
    expect(finalPrice(631, 20, 'nearest')).toBe(505);
    expect(finalPrice(281, 20, 'nearest')).toBe(225);
    expect(finalPrice(313, 20, 'nearest')).toBe(250);
    expect(finalPrice(260, 20, 'nearest')).toBe(208);
    expect(finalPrice(328, 20, 'nearest')).toBe(262);
    expect(finalPrice(250, 25, 'nearest')).toBe(188); // 187.50
    expect(finalPrice(200.99, 50, 'nearest')).toBe(100); // 100.495
  });

  it("'down': se quitan los centavos", () => {
    expect(finalPrice(631, 20, 'down')).toBe(504);
    expect(finalPrice(281, 20, 'down')).toBe(224);
    expect(finalPrice(250, 25, 'down')).toBe(187);
    expect(finalPrice(99.99, 20, 'down')).toBe(79);
  });

  it('nunca regala la pieza ni la sube de precio', () => {
    expect(finalPrice(0.4, 10, 'down')).toBe(0.36);
    expect(finalPrice(0.6, 10, 'nearest')).toBe(0.54);
    expect(finalPrice(631, 100, 'nearest')).toBe(0);
  });

  it('el renglón sale cerrado: 3 × $505; sin la regla, $378.60 de descuento', () => {
    const whole = applySeasonalPromotions([line('mgo', 3, 631)], [promo()], MX);
    expect(whole.totalDiscount).toBe(378);
    const cents = applySeasonalPromotions([line('mgo', 3, 631)], [promo({ config: { percent: 20 } })], MX);
    expect(cents.totalDiscount).toBe(378.6);
  });

  it('los puntos no dependen del redondeo del precio', () => {
    const cfg = { percent: 20, discountPoints: true } as const;
    const cents = applySeasonalPromotions([line('energy', 2, 313, 269)], [promo({ config: { ...cfg } })], MX);
    const whole = applySeasonalPromotions(
      [line('energy', 2, 313, 269)],
      [promo({ config: { ...cfg, priceRounding: 'nearest' } })],
      MX,
    );
    expect([cents.lines[0].points, whole.lines[0].points]).toEqual([430, 430]);
    expect([cents.totalDiscount, whole.totalDiscount]).toEqual([125.2, 126]);
  });

  it('Estados Unidos: el precio antes del impuesto queda en dólares cerrados', () => {
    const r = applySeasonalPromotions([line('mgo', 1, 67), line('donna', 1, 45)], [promo()], US);
    expect(r.lines.map((l) => l.discountAmount)).toEqual([13, 9]);
  });

  it('la config guarda la regla solo con un valor de la lista', () => {
    expect(normalizeSeasonalPromoConfig('percent_off', { percent: 20, priceRounding: 'nearest' })).toEqual({
      percent: 20,
      priceRounding: 'nearest',
    });
    expect(normalizeSeasonalPromoConfig('percent_off', { percent: 20, priceRounding: 'none' })).toEqual({
      percent: 20,
    });
    expect(() => normalizeSeasonalPromoConfig('percent_off', { percent: 20, priceRounding: 'up' })).toThrow(
      /priceRounding/,
    );
  });
});

describe('carrito del POS: el total a cobrar ya sale sin centavos', () => {
  const product = (id: string, price: number, points: number): QuickProduct =>
    ({
      id,
      sku: id.toUpperCase(),
      name: `Producto ${id}`,
      basePrice: price,
      points,
      businessVolume: price,
      taxRate: 0.16,
      isIncludedInPrice: true,
      stock: 50,
    }) as QuickProduct;

  const ctx = (defs: SeasonalPromotionDef[]): SeasonalContext => ({
    defs,
    countryCode: 'MX',
    timezone: TZ,
    giftProducts: {},
  });

  beforeEach(() => {
    usePosCartStore.getState().setSeasonalContext(null);
    usePosCartStore.getState().clearCart();
  });

  it('2 piezas de $631 con 20 % y un producto fuera de la promoción', () => {
    const store = usePosCartStore.getState();
    store.setSeasonalContext(ctx([promo()]));
    store.addItem(product('mgo', 631, 544), 2);
    store.addItem(product('cafe', 185, 150), 1);
    const cart = usePosCartStore.getState().cart;
    expect(cart.items[0].promo).toMatchObject({ discountAmount: 252 });
    expect(cart.items[1].promo).toBeUndefined();
    expect(cart.seasonalDiscount).toBe(252);
    expect(cart.total).toBe(2 * 505 + 185);
  });

  it('los cinco precios de México del 30-dic, una pieza de cada uno', () => {
    const store = usePosCartStore.getState();
    store.setSeasonalContext(
      ctx([promo({ eligibleProductIds: ['mgo', 'donna', 'xuca', 'energy', 'colageno'] })]),
    );
    store.addItem(product('mgo', 631, 544), 1); // 504.80 → 505
    store.addItem(product('donna', 281, 242), 1); // 224.80 → 225
    store.addItem(product('xuca', 281, 242), 1); // 224.80 → 225
    store.addItem(product('energy', 313, 269), 1); // 250.40 → 250
    store.addItem(product('colageno', 260, 224), 1); // 208.00
    const cart = usePosCartStore.getState().cart;
    expect(cart.total).toBe(505 + 225 + 225 + 250 + 208);
    expect(Number.isInteger(cart.total)).toBe(true);
  });

  it("con 'down' el total baja al peso de abajo", () => {
    const store = usePosCartStore.getState();
    store.setSeasonalContext(ctx([promo({ config: { percent: 20, priceRounding: 'down' } })]));
    store.addItem(product('mgo', 631, 544), 2);
    expect(usePosCartStore.getState().cart.total).toBe(2 * 504);
  });

  it('la misma promoción sin la regla cobra con centavos, como siempre', () => {
    const store = usePosCartStore.getState();
    store.setSeasonalContext(ctx([promo({ config: { percent: 20 } })]));
    store.addItem(product('mgo', 631, 544), 2);
    expect(usePosCartStore.getState().cart.total).toBe(1009.6);
  });
});
