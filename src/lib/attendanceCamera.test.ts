import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CAMERA_PREFS,
  cameraAttempts,
  cameraOptions,
  chosenCameraMissing,
  isAutomatic,
  loadCameraPrefs,
  pickCameraId,
  saveCameraPrefs,
} from './attendanceCamera';

/** Almacén en memoria con la forma de localStorage. */
function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const device = (kind: string, deviceId: string, label: string) =>
  ({ kind, deviceId, label }) as Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>;

const DEVICES = [
  device('audioinput', 'mic-1', 'Micrófono'),
  device('videoinput', 'cam-a', 'Integrated Camera (04f2:b6d9)'),
  device('videoinput', 'cam-b', 'HD Webcam (0c45:6366)'),
  device('videoinput', 'cam-c', ''),
];

describe('cámaras del equipo', () => {
  it('lista solo las cámaras, numeradas y sin el identificador USB', () => {
    expect(cameraOptions(DEVICES)).toEqual([
      { deviceId: 'cam-a', number: 1, label: 'Cámara 1 · Integrated Camera' },
      { deviceId: 'cam-b', number: 2, label: 'Cámara 2 · HD Webcam' },
      // Sin permiso todavía, Windows no da el nombre.
      { deviceId: 'cam-c', number: 3, label: 'Cámara 3' },
    ]);
  });

  it('enciende la elegida si sigue conectada; si no, la que entregue Windows', () => {
    const options = cameraOptions(DEVICES);
    expect(pickCameraId(options, { deviceId: 'cam-b', label: 'x', mirror: false })).toBe('cam-b');
    expect(pickCameraId(options, { deviceId: 'cam-zz', label: 'x', mirror: false })).toBeNull();
    expect(pickCameraId(options, DEFAULT_CAMERA_PREFS)).toBeNull();
  });

  it('avisa cuando la cámara elegida ya no está conectada', () => {
    const options = cameraOptions(DEVICES);
    expect(chosenCameraMissing(options, { deviceId: 'cam-zz', label: 'x', mirror: false })).toBe(true);
    expect(chosenCameraMissing(options, { deviceId: 'cam-a', label: 'x', mirror: false })).toBe(false);
    expect(chosenCameraMissing(options, DEFAULT_CAMERA_PREFS)).toBe(false);
    // Sin lista (todavía buscando) no se da por perdida.
    expect(chosenCameraMissing([], { deviceId: 'cam-a', label: 'x', mirror: false })).toBe(false);
  });

  it('con una cámara elegida primero se pide ESA y al final cualquiera', () => {
    const chosen = cameraAttempts('cam-b');
    expect(chosen).toHaveLength(4);
    expect(chosen[0].video).toMatchObject({ deviceId: { exact: 'cam-b' } });
    expect(chosen[1].video).toEqual({ deviceId: { exact: 'cam-b' } });
    expect(chosen[3]).toEqual({ video: true, audio: false });

    const automatic = cameraAttempts(null);
    expect(automatic).toHaveLength(2);
    expect(JSON.stringify(automatic)).not.toContain('deviceId');
  });
});

describe('lo que se guarda en el equipo', () => {
  it('sin nada guardado es automático y sin espejo', () => {
    expect(loadCameraPrefs(memory())).toEqual(DEFAULT_CAMERA_PREFS);
    expect(isAutomatic(DEFAULT_CAMERA_PREFS)).toBe(true);
  });

  it('guarda la cámara y el espejo, y los lee igual', () => {
    const store = memory();
    saveCameraPrefs({ deviceId: 'cam-b', label: 'Cámara 2 · HD Webcam', mirror: true }, store);
    expect(loadCameraPrefs(store)).toEqual({
      deviceId: 'cam-b',
      label: 'Cámara 2 · HD Webcam',
      mirror: true,
    });
  });

  it('solo el espejo también se guarda (cámara automática)', () => {
    const store = memory();
    saveCameraPrefs({ deviceId: null, label: null, mirror: true }, store);
    expect(loadCameraPrefs(store)).toEqual({ deviceId: null, label: null, mirror: true });
  });

  it('restablecer borra lo guardado', () => {
    const store = memory();
    saveCameraPrefs({ deviceId: 'cam-b', label: 'x', mirror: true }, store);
    saveCameraPrefs(DEFAULT_CAMERA_PREFS, store);
    expect(store.data.size).toBe(0);
  });

  it('algo dañado en el almacén no rompe el checador', () => {
    const key = 'tl.pos.checador.camara';
    expect(loadCameraPrefs(memory({ [key]: 'no es json' }))).toEqual(DEFAULT_CAMERA_PREFS);
    expect(loadCameraPrefs(memory({ [key]: '{"deviceId":7,"mirror":"si"}' }))).toEqual(DEFAULT_CAMERA_PREFS);
    expect(loadCameraPrefs(null)).toEqual(DEFAULT_CAMERA_PREFS);
  });
});
