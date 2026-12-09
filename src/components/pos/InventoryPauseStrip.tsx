// InventoryPauseStrip.tsx - Aviso de la caja mientras auditan el inventario de
// la sucursal (2.6.0).
//
// Operaciones (vía Sistemas, 8-dic-2026): «que se congelen las existencias… pero
// que les deje seguir vendiendo… estaría genial que se pusiera en un contorno de
// un color naranja para saber que se está realizando esa auditoría y que está
// congelado el stock pero que pueden seguir vendiendo».
//
// Solo AVISA: la caja vende igual. El congelado lo hace el servidor (lo vendido
// queda apartado y se descuenta cuando Operaciones libera la sucursal).

import { PauseCircle } from 'lucide-react';
import { inventoryPauseSinceText, type PosInventoryPauseState } from '@/lib/inventoryPause';

interface InventoryPauseStripProps {
  pause: PosInventoryPauseState;
  /** Zona horaria de la sucursal (para decir desde qué hora). */
  timeZone?: string;
}

/** Franja bajo el encabezado del POS. */
export function InventoryPauseStrip({ pause, timeZone }: InventoryPauseStripProps) {
  if (!pause.active) return null;
  const since = inventoryPauseSinceText(pause.since, new Date(), timeZone);
  return (
    <div
      role="status"
      data-testid="inventory-pause-strip"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b-2 border-orange-500 bg-orange-100 px-4 py-2 text-sm text-orange-950"
    >
      <PauseCircle className="size-5 shrink-0 text-orange-600" strokeWidth={2} aria-hidden />
      <strong className="uppercase tracking-wide">Auditoría de inventario en curso</strong>
      <span>· existencias congeladas{since ? ` ${since}` : ''}</span>
      <span className="ml-auto font-semibold">Puedes seguir vendiendo con normalidad</span>
    </div>
  );
}

/** Contorno naranja de toda la ventana; no estorba los clics. */
export function InventoryPauseOutline({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div
      aria-hidden
      data-testid="inventory-pause-outline"
      className="pointer-events-none fixed inset-0 z-40 border-[6px] border-orange-500"
    />
  );
}
