import { describe, expect, it } from 'vitest';
import { couponValidationInput } from './couponValidation';
import type { PosCartItem } from '@/types/pos';

/** Un renglón de carrito con lo mínimo que usa el cálculo de la base. */
const item = (over: Partial<PosCartItem>): PosCartItem =>
  ({
    productId: 'p-1',
    sku: '9019',
    name: 'Producto de prueba',
    quantity: 1,
    unitPrice: 391,
    taxRate: 0,
    isIncludedInPrice: true,
    points: 0,
    businessVolume: 0,
    ...over,
  }) as PosCartItem;

describe('lo que el POS manda para validar un cupón', () => {
  it('lleva SIEMPRE la sucursal: en modo staff no hay terminal y sin ella el servidor no valida nada', () => {
    const input = couponValidationInput({
      code: 'memb3000-nra2at ',
      items: [item({})],
      customerId: 'cliente-1',
      branchId: 'sucursal-1',
    });
    expect(input).toEqual({
      code: 'MEMB3000-NRA2AT',
      subtotal: 391,
      customerId: 'cliente-1',
      branchId: 'sucursal-1',
    });
  });

  it('la base es el total CON impuesto del carrito (precio con IVA incluido y sales tax que se añade)', () => {
    const mx = couponValidationInput({
      code: 'X',
      items: [item({ unitPrice: 332, taxRate: 0.16, isIncludedInPrice: true, quantity: 2 })],
      branchId: 'b',
    });
    expect(mx.subtotal).toBe(664);
    const us = couponValidationInput({
      code: 'X',
      items: [item({ unitPrice: 100, taxRate: 0.0825, isIncludedInPrice: false })],
      branchId: 'b',
    });
    expect(us.subtotal).toBe(108.25);
  });

  it('venta al público (sin cliente) o sin sucursal conocida: no manda campos vacíos', () => {
    const input = couponValidationInput({ code: 'X', items: [item({})], customerId: null, branchId: '' });
    expect(input.customerId).toBeUndefined();
    expect(input.branchId).toBeUndefined();
    expect(Object.keys(JSON.parse(JSON.stringify(input))).sort()).toEqual(['code', 'subtotal']);
  });
});
