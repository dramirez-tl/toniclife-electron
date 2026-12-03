// useCameraReport - La caja le avisa al servidor cuántas cámaras ve su equipo
// (2.5.3). Sistemas lo usa para saber en qué cajas falta cámara para el
// Checador. No toca nada de la operación: si el aviso falla, se reintenta solo.
//
//   - Al entrar al POS.
//   - Cuando se conecta o se desconecta una cámara (devicechange).
//   - Cada 30 min se vuelve a mirar; solo se manda si cambió o si el último
//     aviso no llegó (sin red, o servidor que aún no tenía la ruta).

import { useEffect } from 'react';
import {
  readCameraReport,
  sameCameraReport,
  sendCameraReport,
  type CameraReport,
} from '@/lib/deviceReport';

const RECHECK_MS = 30 * 60_000;
/** Windows tarda un momento en listar una cámara recién conectada. */
const DEVICE_CHANGE_SETTLE_MS = 2_000;
/** Al arrancar se deja pasar el primer cobro/cargas de la caja. */
const FIRST_REPORT_DELAY_MS = 5_000;

export function useCameraReport(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    /** Lo último que el servidor SÍ guardó (en esta sesión del POS). */
    let lastSent: CameraReport | null = null;
    let running = false;
    let settleTimer: number | null = null;

    const report = async () => {
      if (cancelled || running) return;
      running = true;
      try {
        const current = await readCameraReport();
        if (cancelled || !current || sameCameraReport(current, lastSent)) return;
        if (await sendCameraReport(current)) lastSent = current;
      } finally {
        running = false;
      }
    };

    const firstTimer = window.setTimeout(() => void report(), FIRST_REPORT_DELAY_MS);
    const recheck = window.setInterval(() => void report(), RECHECK_MS);

    const onDeviceChange = () => {
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        void report();
      }, DEVICE_CHANGE_SETTLE_MS);
    };
    const md = navigator.mediaDevices;
    md?.addEventListener?.('devicechange', onDeviceChange);

    return () => {
      cancelled = true;
      window.clearTimeout(firstTimer);
      window.clearInterval(recheck);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      md?.removeEventListener?.('devicechange', onDeviceChange);
    };
  }, [active]);
}
