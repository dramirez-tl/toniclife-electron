// Tarjeta «Factura global» PLEGABLE en "Ventas recientes" (19-nov-2026).
//
// Las sucursales pidieron poder contraerla: abierta ocupa media columna y
// estorba para ver la lista de ventas. Plegada deja UN renglón con lo que
// importa del día (por emitir y cuánto, emitida, generándose, en error o
// bloqueada), para que nadie olvide emitirla por tenerla cerrada. La
// preferencia se recuerda en el equipo, igual que el panel de ventas plegado.
//
// Aquí solo hay lógica pura (qué dice el renglón y cómo se recuerda); la
// tarjeta vive en components/pos/GlobalDayCard.tsx.

import {
  GLOBAL_DAY_STATUS_LABELS,
  type GlobalDayStatusRow,
} from '@/types/pos';

export const GLOBAL_CARD_COLLAPSED_KEY = 'pos.globalDayCard.collapsed';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function deviceStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** ¿La tarjeta quedó plegada la última vez? Sin preferencia guardada: abierta. */
export function readGlobalCardCollapsed(
  storage: StorageLike | null = deviceStorage(),
): boolean {
  try {
    return storage?.getItem(GLOBAL_CARD_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveGlobalCardCollapsed(
  collapsed: boolean,
  storage: StorageLike | null = deviceStorage(),
): void {
  try {
    storage?.setItem(GLOBAL_CARD_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    /* sin almacenamiento: solo no se recuerda */
  }
}

/** Color del renglón: neutro, bien, atención, error o en proceso. */
export type GlobalSummaryTone = 'muted' | 'ok' | 'warn' | 'error' | 'busy';

export interface GlobalDaySummary {
  text: string;
  tone: GlobalSummaryTone;
}

/**
 * Lo que dice la tarjeta PLEGADA. Corto a propósito (cabe junto al título en
 * el panel angosto): el detalle completo sigue al desplegarla.
 */
export function globalDaySummary(
  row: GlobalDayStatusRow | undefined,
  isLoading: boolean,
  fmt: (n: number) => string,
): GlobalDaySummary {
  if (isLoading) return { text: 'Consultando...', tone: 'muted' };
  if (!row) return { text: 'Sin información', tone: 'muted' };

  switch (row.status) {
    case 'ready': {
      // Con una global por forma de pago (mig 164) puede haber una parte ya
      // emitida: lo que falta es la suma de las formas pendientes.
      const pending = row.pendingForms ?? [];
      const amount =
        pending.length > 0
          ? pending.reduce((sum, f) => sum + Number(f.total), 0)
          : Number(row.total);
      return { text: `Por emitir · ${fmt(amount)}`, tone: 'warn' };
    }
    case 'emitted':
      return row.uncoveredCount > 0
        ? {
            text: `Emitida · faltan ${row.uncoveredCount} ${row.uncoveredCount === 1 ? 'venta' : 'ventas'}`,
            tone: 'warn',
          }
        : { text: `Emitida · ${fmt(Number(row.total))}`, tone: 'ok' };
    case 'blocked':
      if (row.blockReason === 'attempt_in_progress') {
        return row.providerStatus === 'error'
          ? { text: 'Error al timbrar', tone: 'error' }
          : { text: 'Generando…', tone: 'busy' };
      }
      return { text: 'Bloqueada', tone: 'warn' };
    case 'pending_reissue':
      return { text: 'Por reexpedir', tone: 'warn' };
    case 'open':
      return { text: 'Aún no se emite', tone: 'muted' };
    case 'cancelled':
      return { text: 'Cancelada', tone: 'muted' };
    case 'no_sales':
      return { text: 'Sin ventas', tone: 'muted' };
    case 'not_eligible':
      return { text: 'No aplica', tone: 'muted' };
    default:
      return {
        text: GLOBAL_DAY_STATUS_LABELS[row.status] ?? String(row.status),
        tone: 'muted',
      };
  }
}
