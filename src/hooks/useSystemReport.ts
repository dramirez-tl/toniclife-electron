// useSystemReport - La caja le manda al servidor el estado de su equipo (2.6.0):
// hardware, periféricos y uso de CPU y memoria. Sistemas lo ve en el admin
// (Sistemas › Equipos del POS) para decidir qué computadoras cambiar.
//
// No toca nada de la operación: si falla, se reintenta solo.
//   - 1 min después de entrar al POS (deja pasar el arranque y el primer cobro).
//   - Después cada 3 h: el hardware casi no cambia y el uso va promediado.
//   - Si el envío no llegó (sin red, o servidor sin la ruta), reintenta cada 10 min.

import { useEffect } from 'react';
import { readSystemReport, sendSystemReport } from '@/lib/systemReport';

const FIRST_REPORT_DELAY_MS = 60_000;
const CHECK_EVERY_MS = 10 * 60_000;
const REPORT_EVERY_MS = 3 * 60 * 60_000;

/** ¿Toca mandar? (pura) */
export function systemReportDue(now: number, lastSentAt: number | null): boolean {
  return lastSentAt === null || now - lastSentAt >= REPORT_EVERY_MS;
}

export function useSystemReport(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let running = false;
    /** Último envío que el servidor SÍ guardó (en esta sesión del POS). */
    let lastSentAt: number | null = null;

    const report = async () => {
      if (cancelled || running || !systemReportDue(Date.now(), lastSentAt)) return;
      running = true;
      try {
        const current = await readSystemReport();
        if (cancelled || !current) return;
        if (await sendSystemReport(current)) lastSentAt = Date.now();
      } finally {
        running = false;
      }
    };

    const firstTimer = window.setTimeout(() => void report(), FIRST_REPORT_DELAY_MS);
    const recheck = window.setInterval(() => void report(), CHECK_EVERY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(firstTimer);
      window.clearInterval(recheck);
    };
  }, [active]);
}
