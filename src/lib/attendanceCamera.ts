// Cámara del Checador de la caja (2.5.2, igual que «Cámara» en la app de las
// tabletas): cuál de las cámaras del equipo se usa y si la vista va como espejo.
// Se guarda EN EL EQUIPO (no en la licencia ni en el servidor). Puro, sin React.
//
// Pedido de Sistemas (2-dic-2026): "falta el checador en el POS de electron
// para que quede como el de la app… incluida la opción de configurar la cámara".

/** Cómo está configurada la cámara de ESTE equipo. */
export interface CameraPrefs {
  /** La cámara elegida (deviceId del navegador). null = automática. */
  deviceId: string | null;
  /** Su nombre cuando se eligió: es lo que se enseña si ya no está conectada. */
  label: string | null;
  /** true = verse como en un espejo. Solo cambia lo que se VE, no la foto. */
  mirror: boolean;
}

/** Automático: la cámara que entregue Windows y vista tal cual (sin espejo),
 *  que es como se portaba el Checador antes de la 2.5.2. */
export const DEFAULT_CAMERA_PREFS: CameraPrefs = {
  deviceId: null,
  label: null,
  mirror: false,
};

const STORAGE_KEY = 'tl.pos.checador.camara';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Lo guardado en el equipo; cualquier cosa rara = automático. */
export function loadCameraPrefs(
  storage: StorageLike | null = defaultStorage(),
): CameraPrefs {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CAMERA_PREFS;
    const data = JSON.parse(raw) as Record<string, unknown>;
    const deviceId =
      typeof data.deviceId === 'string' && data.deviceId ? data.deviceId : null;
    return {
      deviceId,
      label: deviceId && typeof data.label === 'string' ? data.label : null,
      mirror: data.mirror === true,
    };
  } catch {
    return DEFAULT_CAMERA_PREFS;
  }
}

export function saveCameraPrefs(
  prefs: CameraPrefs,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    if (isAutomatic(prefs)) storage?.removeItem(STORAGE_KEY);
    else storage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* sin almacenamiento: la elección dura mientras el POS esté abierto */
  }
}

export function isAutomatic(prefs: CameraPrefs): boolean {
  return prefs.deviceId === null && !prefs.mirror;
}

/** Una cámara del equipo, como se ofrece en «Cámara». */
export interface CameraOption {
  deviceId: string;
  /** 1, 2, 3… en el orden en que Windows las reporta. */
  number: number;
  /** «Cámara 1 · HD Webcam». */
  label: string;
}

/** Windows agrega el identificador USB al nombre: «HD Webcam (0c45:6366)». */
function cleanLabel(label: string): string {
  return label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim();
}

/** Las cámaras de la lista de dispositivos del navegador, numeradas. */
export function cameraOptions(
  devices: readonly Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>[],
): CameraOption[] {
  return devices
    .filter((d) => d.kind === 'videoinput' && !!d.deviceId)
    .map((d, index) => {
      const name = cleanLabel(d.label ?? '');
      return {
        deviceId: d.deviceId,
        number: index + 1,
        label: name ? `Cámara ${index + 1} · ${name}` : `Cámara ${index + 1}`,
      };
    });
}

/**
 * La cámara que toca encender: la elegida si sigue conectada; si no (o en
 * automático), null = la que entregue Windows.
 */
export function pickCameraId(
  options: readonly CameraOption[],
  prefs: CameraPrefs,
): string | null {
  if (!prefs.deviceId) return null;
  return options.some((o) => o.deviceId === prefs.deviceId)
    ? prefs.deviceId
    : null;
}

/** La cámara elegida ya no está conectada (se usa otra mientras vuelve). */
export function chosenCameraMissing(
  options: readonly CameraOption[],
  prefs: CameraPrefs,
): boolean {
  return (
    !!prefs.deviceId &&
    options.length > 0 &&
    !options.some((o) => o.deviceId === prefs.deviceId)
  );
}

/**
 * Los intentos de encendido, del más exigente al más simple. Con una cámara
 * elegida primero se pide ESA; si no responde, se cae a la que haya (mejor
 * checar con otra cámara que no poder checar).
 */
export function cameraAttempts(deviceId: string | null): MediaStreamConstraints[] {
  const size = { width: { ideal: 640 }, height: { ideal: 480 } };
  const attempts: MediaStreamConstraints[] = [];
  if (deviceId) {
    attempts.push({ video: { deviceId: { exact: deviceId }, ...size }, audio: false });
    attempts.push({ video: { deviceId: { exact: deviceId } }, audio: false });
  }
  attempts.push({ video: size, audio: false });
  attempts.push({ video: true, audio: false });
  return attempts;
}
