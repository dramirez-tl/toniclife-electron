// Reporte del equipo al servidor (2.5.3): cuántas cámaras ve ESTA caja.
//
// Pedido de Sistemas (2-dic-2026): "revisa que puedas detectar quiénes sí
// tienen cámara y quiénes no, para con ese informe yo comprar las cámaras que
// falten". El Checador necesita cámara y solo la caja sabe si tiene una.
//
// Va por su propia ruta (POST /pos-licenses/device-report) y NO dentro del
// heartbeat: un servidor anterior rechaza los campos que no conoce, y el
// latido de la caja no se puede romper por esto. Si el servidor aún no tiene
// la ruta, el aviso simplemente no se guarda y se reintenta más tarde.

import { api } from './api';

/** Lo que se le dice al servidor. */
export interface CameraReport {
  /** Cuántas cámaras ve Windows (0 = ninguna). */
  cameraCount: number;
  /** Sus nombres, cuando Windows los da ("USB2.0 HD UVC WebCam"). */
  cameraLabels: string[];
}

/** Topes del servidor (pos-licenses/lib/device-report.lib.ts). */
export const CAMERA_COUNT_MAX = 16;
export const CAMERA_LABELS_MAX = 8;
export const CAMERA_LABEL_MAX_LENGTH = 120;

/** Windows agrega el identificador USB al nombre: «HD Webcam (0c45:6366)». */
function cleanLabel(label: string | undefined): string {
  return (label ?? '')
    .replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CAMERA_LABEL_MAX_LENGTH);
}

/**
 * Las cámaras de la lista de dispositivos del navegador. Se cuenta por TIPO
 * (videoinput): sin permiso de cámara el navegador entrega la entrada sin
 * nombre ni identificador, y esa cámara existe igual.
 */
export function cameraReportOf(
  devices: readonly Pick<MediaDeviceInfo, 'kind' | 'label'>[],
): CameraReport {
  const cameras = devices.filter((d) => d.kind === 'videoinput');
  return {
    cameraCount: Math.min(cameras.length, CAMERA_COUNT_MAX),
    cameraLabels: cameras
      .map((d) => cleanLabel(d.label))
      .filter((label) => label.length > 0)
      .slice(0, CAMERA_LABELS_MAX),
  };
}

/** ¿Dicen lo mismo? (para no repetir el aviso si nada cambió). */
export function sameCameraReport(
  a: CameraReport | null,
  b: CameraReport | null,
): boolean {
  if (!a || !b) return a === b;
  return (
    a.cameraCount === b.cameraCount &&
    a.cameraLabels.length === b.cameraLabels.length &&
    a.cameraLabels.every((label, i) => label === b.cameraLabels[i])
  );
}

/** Lee las cámaras del equipo. null = este equipo no deja preguntarlo. */
export async function readCameraReport(): Promise<CameraReport | null> {
  try {
    const md = navigator.mediaDevices;
    if (!md?.enumerateDevices) return null;
    return cameraReportOf(await md.enumerateDevices());
  } catch {
    return null;
  }
}

/** Manda el aviso. true = el servidor lo guardó. Nunca lanza. */
export async function sendCameraReport(report: CameraReport): Promise<boolean> {
  try {
    await api.post('/pos-licenses/device-report', report);
    return true;
  } catch {
    // Sin red, o un servidor que aún no tiene la ruta: se reintenta después.
    return false;
  }
}
