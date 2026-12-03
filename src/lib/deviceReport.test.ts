// La caja le dice al servidor cuántas cámaras ve (2-dic-2026, Sistemas: saber
// en qué cajas falta cámara para el Checador y comprar las que falten).
import { describe, expect, it } from 'vitest';
import {
  CAMERA_COUNT_MAX,
  CAMERA_LABELS_MAX,
  CAMERA_LABEL_MAX_LENGTH,
  cameraReportOf,
  sameCameraReport,
} from './deviceReport';

const cam = (label: string) => ({ kind: 'videoinput' as const, label });
const mic = (label: string) => ({ kind: 'audioinput' as const, label });

describe('cameraReportOf', () => {
  it('una caja con una cámara USB: la cuenta y su nombre sin el identificador', () => {
    expect(
      cameraReportOf([mic('Micrófono'), cam('USB2.0 HD UVC WebCam (0c45:6366)')]),
    ).toEqual({ cameraCount: 1, cameraLabels: ['USB2.0 HD UVC WebCam'] });
  });

  it('una caja sin cámara: cero, aunque tenga micrófono y bocinas', () => {
    expect(
      cameraReportOf([
        mic('Micrófono'),
        { kind: 'audiooutput' as const, label: 'Bocinas' },
      ]),
    ).toEqual({ cameraCount: 0, cameraLabels: [] });
    expect(cameraReportOf([])).toEqual({ cameraCount: 0, cameraLabels: [] });
  });

  it('sin permiso el navegador no da el nombre: la cámara cuenta igual', () => {
    expect(cameraReportOf([cam('')])).toEqual({
      cameraCount: 1,
      cameraLabels: [],
    });
  });

  it('dos cámaras (la de la laptop y una USB)', () => {
    expect(
      cameraReportOf([cam('Integrated Camera'), cam('Logitech  C270\n')]),
    ).toEqual({
      cameraCount: 2,
      cameraLabels: ['Integrated Camera', 'Logitech C270'],
    });
  });

  it('respeta los topes del servidor', () => {
    const many = Array.from({ length: 40 }, (_, i) => cam(`Cam ${i}`));
    const report = cameraReportOf(many);
    expect(report.cameraCount).toBe(CAMERA_COUNT_MAX);
    expect(report.cameraLabels).toHaveLength(CAMERA_LABELS_MAX);
    const long = cameraReportOf([cam('x'.repeat(CAMERA_LABEL_MAX_LENGTH + 30))]);
    expect(long.cameraLabels[0]).toHaveLength(CAMERA_LABEL_MAX_LENGTH);
  });
});

describe('sameCameraReport', () => {
  const one = { cameraCount: 1, cameraLabels: ['HD Webcam'] };

  it('igual = no hace falta avisar otra vez', () => {
    expect(sameCameraReport(one, { cameraCount: 1, cameraLabels: ['HD Webcam'] })).toBe(true);
    expect(sameCameraReport(null, null)).toBe(true);
  });

  it('cambió la cuenta o el nombre, o aún no se ha avisado', () => {
    expect(sameCameraReport(one, { cameraCount: 0, cameraLabels: [] })).toBe(false);
    expect(sameCameraReport(one, { cameraCount: 1, cameraLabels: ['Otra'] })).toBe(false);
    expect(sameCameraReport(one, { cameraCount: 1, cameraLabels: [] })).toBe(false);
    expect(sameCameraReport(null, one)).toBe(false);
    expect(sameCameraReport(one, null)).toBe(false);
  });
});
