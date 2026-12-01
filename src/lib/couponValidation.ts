// couponValidation.ts - Lo que el POS le manda al servidor para validar un cupón
// (POST /pos/coupons/validate). Único punto: lo usan el carrito (al teclear el
// cupón) y la re-validación automática de la pantalla.
//
// La SUCURSAL va siempre. En una caja con licencia el servidor la ignora y usa la
// de la terminal; en modo staff (quien entra con su usuario, p. ej. Call Center)
// no hay terminal y, sin ella, el servidor contestaba "No se pudo determinar la
// sucursal de la terminal": ningún cupón se podía aplicar en ese modo (caso del
// 1-dic-2026, cupón personal de la campaña MEMB3000).

import { cartGrossTotal } from '@/stores/pos-cart.store';
import type { PosCartItem } from '@/types/pos';

export interface CouponValidationInput {
  code: string;
  /** Base del descuento: el TOTAL CON IMPUESTO del carrito antes de cualquier descuento. */
  subtotal: number;
  customerId?: string;
  branchId?: string;
}

export function couponValidationInput(args: {
  code: string;
  items: readonly PosCartItem[];
  customerId?: string | null;
  branchId?: string | null;
}): CouponValidationInput {
  return {
    code: args.code.trim().toUpperCase(),
    subtotal: cartGrossTotal(args.items as PosCartItem[]),
    customerId: args.customerId || undefined,
    branchId: args.branchId || undefined,
  };
}
