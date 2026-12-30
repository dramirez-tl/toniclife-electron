// "El 20 % también se descuenta de los puntos, no solo del precio"
// (Operaciones, 30-dic-2026). Un "% de descuento" con `config.discountPoints`
// baja los puntos de las piezas con descuento en ese mismo porcentaje y los
// deja en entero por pieza (269 → 215). El servidor ya lo hace al crear la
// venta (su resultado manda y es lo que imprime el ticket); con la copia nueva
// del motor la pantalla del carrito muestra esos mismos puntos ANTES de cobrar.

import { beforeEach, describe, expect, it } from 'vitest';
import type { QuickProduct } from '@/types/pos';
import {
  applySeasonalPromotions,
  discountedUnitPoints,
  normalizeSeasonalPromoConfig,
  type SeasonalEngineLine,
  type SeasonalPromotionDef,
} from '@/lib/seasonalPromotions';
import { nowLocalIso } from '@/lib/date';
import { unreachablePromoItems } from '@/lib/promoCart';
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
    config: { percent: 20, discountPoints: true },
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
    eligibleProductIds: ['energy', 'donna'],
    gifts: [],
    ...over,
  };
}

const line = (
  productId: string,
  quantity: number,
  unitPrice: number,
  unitPoints: number,
  unitBusinessValue: number,
): SeasonalEngineLine => ({ key: productId, productId, quantity, unitPrice, unitPoints, unitBusinessValue });

const MX = { channel: 'pos' as const, countryCode: 'MX', nowLocal: nowLocalIso(TZ) };
const US = { ...MX, countryCode: 'US' };

describe('motor: el % también en los puntos (misma regla que el API)', () => {
  it('puntos por pieza en entero, mitad hacia arriba', () => {
    expect(discountedUnitPoints(269, 269, 20)).toEqual({ points: 215, businessValue: 215 });
    expect(discountedUnitPoints(242, 242, 20).points).toBe(194);
    expect(discountedUnitPoints(10, 10, 25).points).toBe(8);
    expect(discountedUnitPoints(592, 27, 20)).toEqual({ points: 474, businessValue: 21.6 });
    expect(discountedUnitPoints(269, 269, 0)).toEqual({ points: 269, businessValue: 269 });
  });

  it('México: 2 piezas de $313 con 269 puntos → descuento $125.20 y 430 puntos', () => {
    const r = applySeasonalPromotions([line('energy', 2, 313, 269, 269)], [promo()], MX);
    expect(r.lines[0].discountAmount).toBe(125.2);
    expect(r.lines[0].points).toBe(430);
    expect(r.lines[0].businessValue).toBe(430);
  });

  it('USA: puntos a entero y valor de negocio a centavos', () => {
    const r = applySeasonalPromotions([line('energy', 2, 27, 592, 27)], [promo()], US);
    expect(r.lines[0].points).toBe(948);
    expect(r.lines[0].businessValue).toBe(43.2);
  });

  it('sin la regla, puntos completos; "sin puntos" manda; con tope solo bajan las piezas con descuento', () => {
    const full = applySeasonalPromotions(
      [line('energy', 2, 313, 269, 269)],
      [promo({ config: { percent: 20 } })],
      MX,
    );
    expect(full.lines[0].points).toBe(538);
    const none = applySeasonalPromotions([line('energy', 2, 313, 269, 269)], [promo({ pointsMode: 'none' })], MX);
    expect(none.lines[0].points).toBe(0);
    const capped = applySeasonalPromotions([line('energy', 3, 313, 269, 269)], [promo({ maxPerSale: 1 })], MX);
    expect(capped.lines[0].points).toBe(215 + 269 + 269);
  });

  it('el "lleva N, paga M" no cambia', () => {
    const nxm = promo({
      id: 'promo-6x5',
      code: 'FINDEANO-6X5',
      type: 'nxm',
      config: { buy: 6, pay: 5, sameProductOnly: true },
      eligibleProductIds: ['cafe'],
    });
    const r = applySeasonalPromotions([line('cafe', 6, 37, 820, 37)], [nxm], US);
    expect(r.lines[0].freeQuantity).toBe(1);
    expect(r.lines[0].points).toBe(4100);
  });

  it('la config guarda la regla solo cuando viene en true', () => {
    expect(normalizeSeasonalPromoConfig('percent_off', { percent: 20, discountPoints: true })).toEqual({
      percent: 20,
      discountPoints: true,
    });
    expect(normalizeSeasonalPromoConfig('percent_off', { percent: 20, discountPoints: 'true' })).toEqual({
      percent: 20,
    });
    expect(normalizeSeasonalPromoConfig('percent_off', { percent: 20 })).toEqual({ percent: 20 });
  });
});

describe('carrito del POS: los puntos en pantalla ya salen con el descuento', () => {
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

  it('2 piezas con 20 % y un producto fuera de la promoción', () => {
    const store = usePosCartStore.getState();
    store.setSeasonalContext(ctx([promo()]));
    store.addItem(product('energy', 313, 269), 2);
    store.addItem(product('cafe', 185, 150), 1);
    const cart = usePosCartStore.getState().cart;
    expect(cart.items[0].promo).toMatchObject({ discountAmount: 125.2, points: 430 });
    expect(cart.items[1].promo).toBeUndefined();
    expect(cart.totalPoints).toBe(430 + 150);
    expect(cart.total).toBe(500.8 + 185);
  });

  it('la misma promoción sin la regla deja los puntos completos', () => {
    const store = usePosCartStore.getState();
    store.setSeasonalContext(ctx([promo({ config: { percent: 20 } })]));
    store.addItem(product('energy', 313, 269), 2);
    const cart = usePosCartStore.getState().cart;
    expect(cart.totalPoints).toBe(538);
    expect(cart.total).toBe(500.8);
  });

  // Canje en la misma compra: la caja ofrece y conserva una promoción por
  // puntos según "puntos del cliente + puntos del carrito". El 30-dic usaba
  // la copia anterior del motor (puntos completos), ofrecía la promoción y el
  // servidor la rechazaba al cobrar. Con los puntos reales ya no la ofrece y,
  // si estaba en el carrito, la detecta como inalcanzable para quitarla.
  const promoDeEstaCompra = [
    { productId: 'promo', productSku: 'PROMO-PRUEBA', promoBySale: true, promoMinPoints: 500 },
  ];

  it('con el 20 % en los puntos, la promoción de 500 ya no se alcanza con este carrito', () => {
    const store = usePosCartStore.getState();
    store.setSeasonalContext(ctx([promo()]));
    store.addItem(product('energy', 313, 269), 1); // 215
    store.addItem(product('donna', 290, 242), 1); // 194
    store.addItem(product('cafe', 185, 65), 1); // 65, fuera de la promoción
    const cart = usePosCartStore.getState().cart;
    expect(cart.totalPoints).toBe(474);
    expect(unreachablePromoItems(promoDeEstaCompra, 0, cart.totalPoints)).toEqual([
      { productId: 'promo', productSku: 'PROMO-PRUEBA', promoMinPoints: 500 },
    ]);
    // Si el cliente ya traía puntos en el periodo y con ellos alcanza, se queda.
    expect(unreachablePromoItems(promoDeEstaCompra, 30, cart.totalPoints)).toEqual([]);
  });

  it('con puntos completos, el mismo carrito sí la alcanza', () => {
    const store = usePosCartStore.getState();
    store.setSeasonalContext(ctx([promo({ config: { percent: 20 } })]));
    store.addItem(product('energy', 313, 269), 1);
    store.addItem(product('donna', 290, 242), 1);
    store.addItem(product('cafe', 185, 65), 1);
    const cart = usePosCartStore.getState().cart;
    expect(cart.totalPoints).toBe(576);
    expect(unreachablePromoItems(promoDeEstaCompra, 0, cart.totalPoints)).toEqual([]);
  });
});
