// AttendanceModal - Checador de asistencia del personal de la sucursal.
//
// Flujo tipo kiosco (la terminal queda disponible para el siguiente empleado):
//   1) Se enciende la webcam y se muestra el preview (sin cámara no se puede
//      checar: la foto es la evidencia del registro).
//   2) Quién es:
//      - Caja con el RECONOCIMIENTO DE ROSTRO encendido (2.5.0, como la app de
//        las tabletas): «Tomar foto» → el servidor dice quién es. Si no lo
//        reconoce (no tiene foto en su expediente, no se ve el rostro…) se
//        pide el número.
//      - Las demás (y el modo staff): el empleado teclea su NÚMERO y Enter.
//      El número puede ser el de empleado o el del CHECADOR ANTERIOR.
//   3) Cuatro botones grandes (Entrada / Salida a comer / Regreso de comer /
//      Salida). Cada paso va UNA vez al día: el que ya se registró queda
//      apagado con su hora. Al tocar uno se envía con la foto.
//   4) Pantalla de éxito 4 s (foto, nombre, hora local de la API) y se limpia.
//
// La sucursal REAL la resuelve el servidor (device token de la licencia); el
// branchId viaja para el modo staff y como fallback. La hora que se muestra es
// la que devuelve la API (hora local de la sucursal), no la del equipo.
//
// 2.5.2 (pedido de Sistemas, 2-dic-2026: "que quede como el de la app del
// checador con las mismas funciones, incluida la opción de configurar la
// cámara"):
//   - «Cámara» (engrane): cuál cámara usa este equipo y si se ve como espejo;
//     se guarda en el equipo (lib/attendanceCamera.ts).
//   - «Escanear mi credencial»: el código de barras se lee con el LECTOR DE LA
//     CAJA (el navegador del POS no lee códigos con la cámara). Un lector
//     también se reconoce solo, por lo rápido que "teclea".
//   - La foto debe traer un rostro: lo revisa este equipo (lib/faceCheck.ts);
//     sin rostro pide repetirla y a la tercera seguida deja pasar con aviso.
//   - Cumpleaños (confeti, letrero, gorro y musiquita) y luces de temporada.
//   - «Repetir foto», «Cancelar» (no registra nada) y cuenta regresiva de la
//     cancelación por inactividad.
//
// FOTO PRIMERO, SIEMPRE (Sistemas, 2-dic-2026: "el número de empleado solo debe
// aparecer si no tiene cámara la computadora o si no detectó a la persona"):
// el Checador abre en «Tomar foto» en todas las cajas. Con esa foto se intenta
// reconocer a la persona (cajas con «Rostro» encendido) y con esa misma foto se
// registra. El número (o la credencial) se pide solo si no se le reconoció, si
// la caja no reconoce rostros o si la computadora no tiene cámara; en este
// último caso la checada va SIN foto y el servidor la marca para RRHH.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  X,
  Fingerprint,
  Camera,
  CameraOff,
  Search,
  LogIn,
  Utensils,
  Undo2,
  LogOut,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  WifiOff,
  ScanFace,
  UserX,
  Info,
  Check,
  Settings2,
  ScanBarcode,
  Keyboard,
  RotateCcw,
  Ban,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { posApi } from '@/lib/posApi';
import {
  canRegisterStep,
  faceGate,
  faceMiss,
  facesLabel,
  highlightedStepOf,
  hour12,
  hourRows,
  identifiedByOf,
  isDayRuleCode,
  looksLikeScan,
  mealCaption,
  mealDoneLine,
  nothingLeftToday,
  parseCredentialCode,
  seasonOn,
  splitMeals,
  stepHoursToday,
  withoutPhotoRejected,
  type Season,
} from '@/lib/attendanceSteps';
import {
  DEFAULT_CAMERA_PREFS,
  cameraAttempts,
  cameraOptions,
  loadCameraPrefs,
  pickCameraId,
  saveCameraPrefs,
  type CameraOption,
  type CameraPrefs,
} from '@/lib/attendanceCamera';
import { countFaces } from '@/lib/faceCheck';
import { CameraSettingsPanel } from '@/components/pos/attendance/CameraSettingsPanel';
import {
  BirthdayCelebration,
  PartyHat,
  SeasonLights,
} from '@/components/pos/attendance/Festive';
import { useConnectionStatus } from '@/hooks/useConnectionStatus';
import type {
  AttendanceEventType,
  AttendanceLookupResponse,
  AttendanceEventResponse,
} from '@/types/pos';

/** Etiquetas en español de los cuatro toques del checador. */
export const ATTENDANCE_EVENT_LABELS: Record<AttendanceEventType, string> = {
  check_in: 'Entrada',
  break_out: 'Salida a comer',
  break_in: 'Regreso de comer',
  check_out: 'Salida',
};

const EVENT_OPTIONS: {
  type: AttendanceEventType;
  label: string;
  Icon: LucideIcon;
}[] = [
  { type: 'check_in', label: 'Entrada', Icon: LogIn },
  { type: 'break_out', label: 'Salida a comer', Icon: Utensils },
  { type: 'break_in', label: 'Regreso de comer', Icon: Undo2 },
  { type: 'check_out', label: 'Salida', Icon: LogOut },
];

/** Duración de la pantalla de éxito antes de limpiar para el siguiente. */
const SUCCESS_MS = 4_000;

/** Si alguien ya identificado se va sin checar, su nombre no se queda en
 *  pantalla para el siguiente (igual que en la app de las tabletas). */
const IDLE_MS = 40_000;

/** Los últimos segundos antes de cancelar por inactividad se avisan. */
const IDLE_WARN_MS = 10_000;

/** Lo que se le dice a quien ya se tomó la foto y ahora debe identificarse. */
const PHOTO_TAKEN_NOTICE =
  'Ya tenemos tu foto. Ahora teclea tu número de empleado (también sirve el del checador anterior) o escanea tu credencial.';

/** Mismo texto con el que el servidor dice que la foto no trae rostro. */
const NO_FACE_MESSAGE =
  faceMiss('no_face').message ?? 'No se ve ningún rostro en la foto.';

/** data: URL → Blob sin pasar por fetch() (la CSP del build no permite blob:
 *  ni peticiones a data:). */
function dataUrlToBlob(dataUrl: string): Blob {
  const [head, base64] = dataUrl.split(',');
  const mime = /:(.*?);/.exec(head)?.[1] ?? 'image/jpeg';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Mensaje de error de la API (o el fallback). */
function apiMessage(err: unknown, fallback: string): string {
  const e = err as {
    response?: { data?: { message?: string | string[] } };
    message?: string;
  };
  const msg = e.response?.data?.message;
  if (Array.isArray(msg)) return msg[0] ?? fallback;
  return msg || e.message || fallback;
}

/** Código de error de la API (p. ej. ATTENDANCE_ALREADY_REGISTERED_TODAY). */
function apiCode(err: unknown): string | null {
  const e = err as { response?: { data?: { code?: string } } };
  return e.response?.data?.code ?? null;
}

interface AttendanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Sucursal EFECTIVA que opera la terminal (incluye el modo staff). */
  branch: { id: string; code: string; name: string; timezone?: string };
  /** Esta caja reconoce por el rostro (interruptor por caja en el admin). */
  faceRecognition?: boolean;
}

export function AttendanceModal({
  isOpen,
  onClose,
  branch,
  faceRecognition = false,
}: AttendanceModalProps) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  /** Nombres de las cámaras que Windows reporta (ayuda a soporte). */
  const [cameraDevices, setCameraDevices] = useState<string[]>([]);
  /** Contador para forzar un nuevo intento de encender la cámara. */
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [employeeNumber, setEmployeeNumber] = useState('');
  const [lookup, setLookup] = useState<AttendanceLookupResponse | null>(null);
  const [looking, setLooking] = useState(false);
  const [saving, setSaving] = useState<AttendanceEventType | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{
    event: AttendanceEventResponse;
    /** null = se checó sin foto (la computadora no tiene cámara). */
    photo: string | null;
  } | null>(null);
  /** 'photo' = se toma la foto (siempre lo primero); 'number' = se pide el
   *  número porque no se reconoció a la persona. */
  const [mode, setMode] = useState<'photo' | 'number'>('photo');
  /** La foto tomada al principio: con ESA se registra, se reconozca o no. */
  const [shot, setShot] = useState<string | null>(null);
  const [identifying, setIdentifying] = useState(false);
  /** A la persona en pantalla la reconoció el servidor por su rostro. */
  const [byFace, setByFace] = useState(false);
  /** Aviso azul: por qué se está pidiendo el número. */
  const [notice, setNotice] = useState<string | null>(null);

  // ---- 2.5.2: como la app de las tabletas ----------------------------------
  /** Cámara elegida y espejo, guardados en este equipo. */
  const [cameraPrefs, setCameraPrefs] = useState<CameraPrefs>(() =>
    loadCameraPrefs(),
  );
  /** Las cámaras que reporta Windows, para elegir. */
  const [cameraList, setCameraList] = useState<CameraOption[]>([]);
  /** La cámara que quedó encendida (para marcar «En uso»). */
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** «Escanear mi credencial»: se espera el lector de códigos de la caja. */
  const [scanMode, setScanMode] = useState(false);
  /** A la persona en pantalla se le identificó con su credencial. */
  const [byCredential, setByCredential] = useState(false);
  /** Fotos seguidas sin rostro (a la tercera se deja pasar con aviso). */
  const [noFaceTries, setNoFaceTries] = useState(0);
  /** Lo que vio el detector del equipo: "1 rostro detectado". */
  const [faceNote, setFaceNote] = useState('');
  /** Segundos que faltan para cancelar por inactividad (null = sin aviso). */
  const [idleLeft, setIdleLeft] = useState<number | null>(null);
  /** La checada anterior se canceló sola por inactividad. */
  const [idleCancelled, setIdleCancelled] = useState(false);
  /** Decoración de temporada (se decide al abrir el Checador). */
  const [season, setSeason] = useState<Season>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const successTimerRef = useRef<number | null>(null);
  /** Momento de cada tecla del número: un lector de códigos teclea de golpe. */
  const keyTimesRef = useRef<number[]>([]);
  /** Último toque o tecla dentro del Checador (para la inactividad). */
  const lastActivityRef = useRef(Date.now());

  const { status } = useConnectionStatus();
  const offline = status === 'offline';
  const busy = looking || identifying || saving !== null;

  /** Apaga la cámara (libera el led/dispositivo al cerrar el modal). */
  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setStream(null);
    setActiveDeviceId(null);
  }, []);

  /** La cámara elegida en «Cámara» (null = automática). Cambiarla reinicia la
   *  cámara; cambiar solo el espejo, no. */
  const chosenDeviceId = cameraPrefs.deviceId;

  // Cámara: se enciende al abrir y se apaga SIEMPRE al cerrar/desmontar.
  // Robusta a lo que pasa en sucursal: cámara ocupada por otro programa (el
  // checador anterior en el navegador), USB que se desconecta y se vuelve a
  // conectar, drivers que rechazan la resolución pedida y el candado de
  // privacidad de Windows. Cada caso tiene su mensaje, hay botón Reintentar,
  // se reintenta solo cada 5 s mientras el modal siga abierto y se escucha
  // el evento devicechange para arrancar en cuanto vuelva la cámara.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    let retryTimer: number | null = null;
    setCameraError(null);
    const md = navigator.mediaDevices;

    const scheduleRetry = () => {
      if (cancelled || retryTimer !== null) return;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (!cancelled) setCameraAttempt((n) => n + 1);
      }, 5000);
    };

    const readCameras = async (): Promise<CameraOption[]> => {
      try {
        return cameraOptions(await md.enumerateDevices());
      } catch {
        return [];
      }
    };

    const run = async () => {
      if (!md?.getUserMedia) {
        setCameraError('Esta versión del POS no puede usar la cámara. Actualiza el POS.');
        return;
      }
      // Qué cámaras ve Windows (antes del permiso las etiquetas pueden venir
      // vacías; se vuelven a leer después de encenderla).
      const found = await readCameras();
      if (cancelled) return;
      const labels = found.map((c) => c.label);
      setCameraDevices(labels);
      setCameraList(found);

      // La cámara elegida en «Cámara» si sigue conectada; si no (o en
      // automático), la que entregue Windows.
      const attempts = cameraAttempts(
        pickCameraId(found, { ...DEFAULT_CAMERA_PREFS, deviceId: chosenDeviceId }),
      );
      let lastErr: unknown = null;
      for (const constraints of attempts) {
        try {
          const s = await md.getUserMedia(constraints);
          if (cancelled) {
            s.getTracks().forEach((t) => t.stop());
            return;
          }
          streamRef.current = s;
          setStream(s);
          setCameraError(null);
          setActiveDeviceId(
            s.getVideoTracks()[0]?.getSettings().deviceId ?? null,
          );
          // Con permiso concedido las etiquetas ya vienen con nombre.
          const named = await readCameras();
          if (!cancelled && named.length > 0) {
            setCameraDevices(named.map((c) => c.label));
            setCameraList(named);
          }
          // Si la cámara se desconecta a media sesión, avisar y reintentar.
          s.getVideoTracks().forEach((t) => {
            t.addEventListener('ended', () => {
              if (cancelled) return;
              stopCamera();
              setCameraError(
                'La cámara se desconectó. Revisa el cable USB; el checador la volverá a encender solo.',
              );
              scheduleRetry();
            });
          });
          return;
        } catch (err) {
          lastErr = err;
          const name = (err as { name?: string })?.name;
          // Solo vale la pena el segundo intento cuando el problema fue la
          // resolución pedida; los demás errores son de dispositivo/permiso.
          if (name !== 'OverconstrainedError' && name !== 'ConstraintNotSatisfiedError') break;
        }
      }
      if (cancelled) return;
      const name = (lastErr as { name?: string })?.name ?? '';
      const detected = labels.length > 0;
      let message: string;
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        message =
          'Windows bloqueó el acceso a la cámara. Actívala en Configuración > Privacidad > Cámara (permitir a las aplicaciones de escritorio) y pulsa Reintentar.';
      } else if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
        message =
          'La cámara está conectada pero otro programa la está usando (por ejemplo el checador anterior en el navegador, Zoom o Teams). Ciérralo y pulsa Reintentar.';
      } else if (detected) {
        message = `La cámara no respondió (${name || 'error desconocido'}). Desconéctala y vuelve a conectarla; el checador reintenta solo.`;
      } else {
        message =
          'No se detectó una cámara conectada a esta terminal. Revisa el cable USB o prueba otro puerto; el checador la buscará solo cada 5 segundos.';
      }
      setCameraError(message);
      scheduleRetry();
    };

    void run();

    // Cámara que se conecta/desconecta mientras el modal está abierto.
    const onDeviceChange = () => {
      if (cancelled || streamRef.current) return;
      setCameraAttempt((n) => n + 1);
    };
    md?.addEventListener?.('devicechange', onDeviceChange);

    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      md?.removeEventListener?.('devicechange', onDeviceChange);
      stopCamera();
    };
  }, [isOpen, cameraAttempt, stopCamera, chosenDeviceId]);

  // Temporada: se decide cada vez que se abre (el POS pasa días abierto).
  useEffect(() => {
    if (isOpen) setSeason(seasonOn(new Date()));
  }, [isOpen]);

  // Enlaza el stream al <video> (srcObject, NO blob: — la CSP lo bloquearía).
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    void video.play().catch(() => {
      /* autoplay en muted: si falla, el usuario verá el aviso de cámara */
    });
    return () => {
      video.srcObject = null;
    };
  }, [stream]);

  // Limpieza al cerrar: nada del empleado anterior sobrevive al siguiente.
  useEffect(() => {
    if (isOpen) return;
    if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
    successTimerRef.current = null;
    setEmployeeNumber('');
    setLookup(null);
    setLooking(false);
    setSaving(null);
    setError(null);
    setSuccess(null);
    setShot(null);
    setIdentifying(false);
    setByFace(false);
    setNotice(null);
    setScanMode(false);
    setByCredential(false);
    setNoFaceTries(0);
    setFaceNote('');
    setIdleLeft(null);
    setIdleCancelled(false);
    setSettingsOpen(false);
    keyTimesRef.current = [];
    setMode('photo');
  }, [isOpen]);

  // El temporizador de la pantalla de éxito muere con el componente.
  useEffect(
    () => () => {
      if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
    },
    [],
  );

  /** El foco va a lo que sigue: «Tomar foto» o el número. */
  const focusNext = useCallback((next: 'photo' | 'number') => {
    window.setTimeout(() => {
      // Sin cámara no hay botón de foto: el foco va al número.
      const button = document.getElementById('attendance-take-photo');
      if (next === 'photo' && button) button.focus();
      else inputRef.current?.focus();
    }, 50);
  }, []);

  /** Deja la pantalla lista para el siguiente empleado. */
  const resetForNext = useCallback(() => {
    if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
    successTimerRef.current = null;
    setSuccess(null);
    setLookup(null);
    setEmployeeNumber('');
    setError(null);
    setShot(null);
    setByFace(false);
    setNotice(null);
    setScanMode(false);
    setByCredential(false);
    setNoFaceTries(0);
    setFaceNote('');
    setIdleLeft(null);
    keyTimesRef.current = [];
    setMode('photo');
    focusNext('photo');
  }, [focusNext]);

  // Alguien ya identificado que se va sin checar: a los 40 s se limpia, para
  // que el siguiente no cheque a su nombre.
  // Cualquier toque o tecla dentro del Checador reinicia la cuenta; los
  // últimos 10 s se avisan en pantalla.
  useEffect(() => {
    if (!isOpen || !lookup || success) {
      setIdleLeft(null);
      return;
    }
    lastActivityRef.current = Date.now();
    const tick = window.setInterval(() => {
      const left = IDLE_MS - (Date.now() - lastActivityRef.current);
      if (left <= 0) {
        if (!saving) {
          resetForNext();
          setIdleCancelled(true);
        }
        return;
      }
      setIdleLeft(left <= IDLE_WARN_MS ? Math.ceil(left / 1000) : null);
    }, 500);
    return () => window.clearInterval(tick);
  }, [isOpen, lookup, success, saving, resetForNext]);

  /** Alguien tocó o tecleó algo: no está inactivo. */
  const markActivity = () => {
    lastActivityRef.current = Date.now();
    if (idleCancelled) setIdleCancelled(false);
  };

  /** «Cámara»: guarda en el equipo lo elegido. */
  const changeCameraPrefs = (next: CameraPrefs) => {
    setCameraPrefs(next);
    saveCameraPrefs(next);
  };

  /** Pasa a teclear el número (con el motivo, si lo hay). La foto ya tomada
   *  se conserva: con ella se registra. */
  const goToNumber = useCallback(
    (why: string | null = null) => {
      setLookup(null);
      setByFace(false);
      setError(null);
      setByCredential(false);
      setNotice(why);
      setMode('number');
      focusNext('number');
    },
    [focusNext],
  );

  const goToPhoto = useCallback(() => {
    setLookup(null);
    setByFace(false);
    setShot(null);
    setError(null);
    setNotice(null);
    setByCredential(false);
    setScanMode(false);
    setFaceNote('');
    keyTimesRef.current = [];
    setEmployeeNumber('');
    setMode('photo');
    focusNext('photo');
  }, [focusNext]);

  const handleClose = () => {
    if (busy) return;
    stopCamera();
    onClose();
  };

  /** Busca al empleado por número y trae su último toque + tipo sugerido. */
  const handleLookup = async () => {
    const typed = employeeNumber.trim();
    if (!typed || looking) return;
    // ¿Lo tecleó una persona o lo "escribió" el lector de la caja al leer la
    // credencial? El lector manda todo de golpe.
    const times = keyTimesRef.current;
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    keyTimesRef.current = [];
    const scanned = scanMode || looksLikeScan(gaps);
    const number = scanned ? parseCredentialCode(typed) : typed;
    if (!number) {
      setError(
        'Eso no es el código de una credencial. Pasa por el lector el código de barras del reverso (no el cuadro QR) o teclea tu número.',
      );
      setEmployeeNumber('');
      return;
    }
    if (offline) {
      setError('Sin conexión con el servidor: no se puede checar.');
      return;
    }
    setLooking(true);
    setError(null);
    setLookup(null);
    setByFace(false);
    try {
      const result = await posApi.lookupAttendanceEmployee(number, branch.id);
      setLookup(result);
      setByCredential(scanned);
      setScanMode(false);
      // Lo leído de la credencial se deja ya limpio (mayúsculas, sin espacios).
      if (scanned) setEmployeeNumber(number);
    } catch (err) {
      const message = apiMessage(err, 'No se pudo consultar ese número');
      setError(message);
      toast.error(message);
      inputRef.current?.select();
    } finally {
      setLooking(false);
    }
  };

  /** Captura el cuadro actual de la cámara como data: URL JPEG. */
  const capturePhoto = (): string | null => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  };

  /** La foto debe traer un rostro (lo revisa este equipo, sin mandarla a
   *  ningún lado). true = se puede seguir. Sin rostro pide repetirla; a la
   *  tercera seguida deja pasar con aviso (ver faceGate). */
  const passesFaceCheck = async (): Promise<boolean> => {
    const faces = await countFaces(videoRef.current);
    const gate = faceGate(faces, noFaceTries);
    if (gate === 'retake') {
      setNoFaceTries((n) => n + 1);
      setFaceNote('');
      setError(NO_FACE_MESSAGE);
      return false;
    }
    setNoFaceTries(0);
    setFaceNote(
      gate === 'pass_unseen'
        ? 'No vimos un rostro en la foto; se registra así.'
        : facesLabel(faces),
    );
    return true;
  };

  /** «Tomar foto»: toma la foto y le pregunta al servidor de quién es ese
   *  rostro. Si lo reconoce, ya no hace falta número. */
  const handleTakePhoto = async () => {
    if (busy || lookup) return;
    if (offline) {
      setError('Sin conexión con el servidor: no se puede checar.');
      return;
    }
    const photo = capturePhoto();
    if (!photo) {
      setError(
        'La cámara aún no está lista. Espera un momento e intenta de nuevo.',
      );
      return;
    }
    setIdentifying(true);
    setError(null);
    setNotice(null);
    try {
      if (!(await passesFaceCheck())) {
        focusNext('photo');
        return;
      }
      // La foto ya quedó tomada: con ESA se registra, se reconozca o no.
      setShot(photo);
      // Caja sin reconocimiento de rostro: sigue el número, sin mandar la foto
      // a comparar.
      if (!faceRecognition) {
        goToNumber(PHOTO_TAKEN_NOTICE);
        return;
      }
      const result = await posApi.identifyAttendanceFace(
        dataUrlToBlob(photo),
        branch.id,
      );
      if (result.matched) {
        setByFace(true);
        setLookup(result);
        return;
      }
      const miss = faceMiss(result.reason);
      if (miss.retake) {
        setShot(null);
        setError(miss.message);
        focusNext('photo');
      } else {
        goToNumber(miss.message ?? PHOTO_TAKEN_NOTICE);
      }
    } catch (err) {
      // El reconocimiento falló (red, servidor): se sigue con el número.
      goToNumber(
        `${apiMessage(err, 'No se pudo reconocer tu rostro en este momento')}. Teclea tu número de empleado o el del checador anterior.`,
      );
    } finally {
      setIdentifying(false);
    }
  };

  /** Registra el toque elegido con la foto tomada al principio. En una
   *  computadora sin cámara se registra sin foto (lo marca el servidor). */
  const handleRegister = async (eventType: AttendanceEventType) => {
    if (!lookup || busy) return;
    if (offline) {
      setError('Sin conexión con el servidor: no se puede checar.');
      return;
    }
    const photo = shot ?? (noCamera ? null : capturePhoto());
    if (!photo && !noCamera) {
      const message =
        'La cámara aún no está lista. Espera un momento e intenta de nuevo.';
      setError(message);
      toast.error(message);
      return;
    }
    setSaving(eventType);
    setError(null);
    try {
      // Con número o credencial la foto es la de este momento: debe traer un
      // rostro (la del reconocimiento ya se revisó al tomarla).
      if (!shot && !noCamera && !(await passesFaceCheck())) return;
      const form = new FormData();
      form.append('employeeNumber', lookup.employee.employeeNumber);
      form.append('eventType', eventType);
      // Cómo se supo quién es: rostro, credencial o número.
      form.append('identifiedBy', identifiedByOf({ byFace, byCredential }));
      if (photo) form.append('photo', dataUrlToBlob(photo), 'foto.jpg');
      // Sin cámara en el equipo: el servidor guarda la checada sin foto y lo
      // deja anotado para Recursos Humanos.
      else form.append('noCamera', 'true');
      const event = await posApi.registerAttendance(form, branch.id);
      setSuccess({ event, photo });
      toast.success(
        `${ATTENDANCE_EVENT_LABELS[event.eventType]} registrada — ${hour12(
          event.localTime,
        )}`,
        { description: event.employee.name ?? event.employee.employeeNumber },
      );
      successTimerRef.current = window.setTimeout(resetForNext, SUCCESS_MS);
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response
        ?.status;
      // Un servidor anterior al cambio «sin cámara» rechaza la checada sin foto.
      const message = withoutPhotoRejected(status, !photo)
        ? 'El servidor todavía no acepta checadas sin foto. Avisa a Sistemas.'
        : apiMessage(err, 'No se pudo registrar el movimiento');
      setError(message);
      toast.error(message);
      // Con lo ya checado hoy ese paso no va (lo registró otra caja o el
      // checador de tableta): se vuelve a leer el día para que los botones
      // digan la verdad.
      if (isDayRuleCode(apiCode(err))) {
        try {
          const fresh = await posApi.lookupAttendanceEmployee(
            lookup.employee.employeeNumber,
            branch.id,
          );
          setLookup(fresh);
        } catch {
          /* se queda el aviso del servidor */
        }
      }
    } finally {
      setSaving(null);
    }
  };

  const otherBranch =
    !!lookup?.employee.branchId && lookup.employee.branchId !== branch.id;
  /** La computadora no tiene cámara (o no respondió): se checa con número. */
  const noCamera = !stream && !!cameraError;
  const canTakePhoto = !!stream && !cameraError && !offline;
  /** Se puede registrar: ya hay foto, hay cámara para tomarla, o no hay cámara. */
  const canCheck = !offline && (!!shot || noCamera || (!!stream && !cameraError));
  /** Lo que toca enseñar: la foto primero; el número solo sin cámara o si no
   *  se reconoció a la persona. */
  const effectiveMode: 'photo' | 'number' = noCamera ? 'number' : mode;
  /** Las horas de lo que ya registró hoy (la comida puede traer varias). */
  const hoursToday = lookup ? stepHoursToday(lookup) : {};
  const nothingLeft = !!lookup && nothingLeftToday(lookup);
  const highlighted = lookup ? highlightedStepOf(lookup) : null;
  /** Lo que lleva de comida hoy, para el botón del regreso. */
  const mealNote = lookup ? mealCaption(lookup) : null;
  const mealDone = success
    ? mealDoneLine(success.event, lookup?.breakLimitMinutes)
    : null;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !busy) handleClose();
      }}
    >
      <DialogContent
        // sm:max-w-3xl: el diálogo base trae sm:max-w-lg y un max-w-3xl a secas
        // no lo vence (el Checador se veía de 512 px y los botones cortaban su texto).
        className="max-w-3xl sm:max-w-3xl max-h-[92vh] overflow-y-auto gap-0 p-0 rounded-2xl"
        showCloseButton={false}
        onInteractOutside={(e) => {
          if (busy) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (busy) e.preventDefault();
        }}
        onOpenAutoFocus={(e) => {
          // Kiosco: el foco va a «Tomar foto» o al número de empleado, no al
          // botón de cerrar (el primer elemento enfocable del DOM).
          e.preventDefault();
          focusNext('photo');
        }}
      >
        {season === 'christmas' && <SeasonLights />}

        {/* Header */}
        <DialogHeader className="flex-row items-center justify-between space-y-0 px-6 py-4 border-b text-left">
          <div>
            <DialogTitle className="flex items-center gap-2 text-lg font-bold text-foreground">
              <Fingerprint className="size-5 text-primary" />
              Checador
            </DialogTitle>
            <DialogDescription className="text-xs">
              Registra tu entrada, comida y salida — {branch.code} —{' '}
              {branch.name}
            </DialogDescription>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant={settingsOpen ? 'secondary' : 'ghost'}
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => setSettingsOpen((v) => !v)}
              aria-expanded={settingsOpen}
              title="Elegir la cámara y la vista de espejo"
            >
              <Settings2 className="size-4" />
              Cámara
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={handleClose}
              disabled={busy}
              aria-label="Cerrar"
            >
              <X className="size-4 text-muted-foreground" />
            </Button>
          </div>
        </DialogHeader>

        <div
          className="grid gap-5 px-6 py-5 md:grid-cols-[260px_1fr]"
          onPointerDown={markActivity}
          onKeyDown={markActivity}
        >
          {/* Cámara: siempre montada (el <video> no se desmonta ni en éxito). */}
          <div className="space-y-2">
            <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border bg-black">
              <video
                ref={videoRef}
                muted
                playsInline
                autoPlay
                className={cn(
                  'h-full w-full object-cover',
                  !stream && 'opacity-0',
                  // Espejo: solo la vista; la foto se toma como la ve la cámara.
                  cameraPrefs.mirror && '-scale-x-100',
                )}
              />
              {!stream && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-xs text-white/80">
                  {cameraError ? (
                    <>
                      <CameraOff className="size-6" />
                      <span>{cameraError}</span>
                      <span className="text-[10px] text-white/60">
                        {cameraDevices.length > 0
                          ? `Cámaras detectadas: ${cameraDevices.join(', ')}`
                          : 'Windows no reporta ninguna cámara conectada.'}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="mt-1"
                        onClick={() => setCameraAttempt((n) => n + 1)}
                      >
                        Reintentar
                      </Button>
                    </>
                  ) : (
                    <>
                      <Loader2 className="size-6 animate-spin" />
                      <span>Encendiendo la cámara…</span>
                    </>
                  )}
                </div>
              )}
              {!!stream && <FaceGuide />}
              {!!stream && (
                <span className="absolute left-2 top-2 flex items-center gap-1 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  <span className="size-1.5 rounded-full bg-red-500" />
                  EN VIVO
                </span>
              )}
              {!!stream && (
                <span className="absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white">
                  Coloca tu rostro dentro del óvalo
                </span>
              )}
            </div>
            <p className="flex items-start gap-1 text-[11px] text-muted-foreground">
              {noCamera ? (
                <CameraOff className="mt-px size-3 shrink-0" />
              ) : (
                <Camera className="mt-px size-3 shrink-0" />
              )}
              {noCamera
                ? 'Sin cámara en este equipo: tu registro se guarda sin foto y Recursos Humanos lo ve marcado así.'
                : 'La foto se toma en el momento de checar y queda guardada en tu registro de asistencia.'}
            </p>
            {faceNote && (
              <p className="text-[11px] font-medium text-emerald-700">
                {faceNote}
              </p>
            )}
            {settingsOpen && (
              <CameraSettingsPanel
                options={cameraList}
                prefs={cameraPrefs}
                activeDeviceId={activeDeviceId}
                onChange={changeCameraPrefs}
                onRescan={() => setCameraAttempt((n) => n + 1)}
                onReset={() => changeCameraPrefs(DEFAULT_CAMERA_PREFS)}
                disabled={busy}
              />
            )}
          </div>

          {/* Flujo: número → tipo de movimiento → éxito */}
          <div className="relative min-w-0 space-y-3">
            {offline && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                <WifiOff className="size-4 shrink-0" />
                Sin conexión con el servidor. El checador vuelve solo en cuanto
                se restablezca la red.
              </div>
            )}

            {idleCancelled && !lookup && !success && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                <Info className="size-4 shrink-0" />
                Se canceló por inactividad. No se registró nada.
              </div>
            )}

            {/* Cumpleaños: una vez por persona identificada. */}
            {lookup?.isBirthday && (
              <BirthdayCelebration
                key={lookup.employee.employeeNumber}
                name={lookup.employee.name ?? ''}
              />
            )}

            {success ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-5 text-center">
                <div className="relative">
                  {success.photo ? (
                    <img
                      src={success.photo}
                      alt="Foto del registro"
                      className="size-28 rounded-xl border-2 border-emerald-300 object-cover"
                    />
                  ) : (
                    <div className="flex size-28 items-center justify-center rounded-xl border-2 border-dashed border-emerald-300 text-emerald-700">
                      <CameraOff className="size-8" />
                    </div>
                  )}
                  {lookup?.isBirthday && (
                    <PartyHat className="pointer-events-none absolute -top-8 left-1/2 w-12 -translate-x-1/2 -rotate-12" />
                  )}
                </div>
                <div className="flex items-center gap-1.5 text-emerald-700">
                  <CheckCircle2 className="size-5" />
                  <span className="text-base font-bold">
                    {ATTENDANCE_EVENT_LABELS[success.event.eventType]}{' '}
                    registrada
                  </span>
                </div>
                <div className="text-sm font-semibold text-foreground">
                  {success.event.employee.name ?? success.event.employee.employeeNumber}
                </div>
                <div className="font-mono text-3xl font-bold tabular-nums text-emerald-800">
                  {hour12(success.event.localTime)}
                </div>
                {mealDone && (
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-emerald-800">
                    <Utensils className="size-4" />
                    {mealDone}
                  </div>
                )}
                <div className="text-[11px] text-muted-foreground">
                  {success.event.branch.name} · {success.event.localDate} ·{' '}
                  {success.event.employee.employeeNumber}
                </div>
                {(!success.event.photoUploaded || !success.photo) && (
                  <p className="text-[11px] font-medium text-amber-700">
                    {success.photo
                      ? 'Tu registro quedó guardado, pero la foto no se pudo subir.'
                      : 'Tu registro quedó guardado sin foto: esta computadora no tiene cámara.'}
                  </p>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-1"
                  onClick={resetForNext}
                >
                  Listo — siguiente empleado
                </Button>
              </div>
            ) : (
              <>
                {/* Primero por el rostro (cajas con el reconocimiento encendido). */}
                {effectiveMode === 'photo' && !lookup && (
                  <div className="space-y-2.5">
                    <Button
                      id="attendance-take-photo"
                      className="h-16 w-full gap-2 rounded-xl text-base font-bold"
                      onClick={() => void handleTakePhoto()}
                      disabled={!canTakePhoto || busy}
                    >
                      {identifying ? (
                        <Loader2 className="size-5 animate-spin" />
                      ) : (
                        <ScanFace className="size-5" />
                      )}
                      {identifying ? 'Reconociendo tu rostro…' : 'Tomar foto'}
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      Colócate frente a la cámara, con el rostro dentro del
                      óvalo, y presiona <b>Tomar foto</b> (o <b>Enter</b>).{' '}
                      {faceRecognition
                        ? 'Si te reconocemos por tu rostro, no necesitas número.'
                        : 'Después te pedimos tu número de empleado o tu credencial.'}
                    </p>
                  </div>
                )}

                {effectiveMode === 'number' && (
                  <div className="space-y-1.5">
                    {noCamera && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                        <CameraOff className="mt-px size-4 shrink-0" />
                        <span>
                          Esta computadora no tiene cámara (o no respondió). Checa
                          con tu número de empleado o tu credencial: el registro
                          quedará sin foto.
                        </span>
                      </div>
                    )}
                    {shot && !lookup && (
                      <div className="flex flex-wrap items-center gap-2">
                        <img
                          src={shot}
                          alt="Tu foto"
                          className="size-10 rounded-lg border object-cover"
                        />
                        <span className="text-[11px] text-muted-foreground">
                          Esta es la foto de tu checada.
                        </span>
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-auto gap-1 p-0 text-xs"
                          onClick={goToPhoto}
                          disabled={busy}
                        >
                          <RotateCcw className="size-3.5" />
                          Repetir foto
                        </Button>
                      </div>
                    )}
                    {notice && (
                      <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-medium text-sky-800">
                        <Info className="mt-px size-4 shrink-0" />
                        <span>{notice}</span>
                      </div>
                    )}
                    <Label htmlFor="attendance-number">
                      {scanMode ? 'Credencial' : 'Número de empleado'}
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        id="attendance-number"
                        ref={inputRef}
                        autoFocus
                        autoComplete="off"
                        inputMode="text"
                        placeholder={
                          scanMode ? 'Esperando la credencial…' : 'Ej. 1234'
                        }
                        value={employeeNumber}
                        onChange={(e) => {
                          setEmployeeNumber(e.target.value);
                          if (e.target.value === '') keyTimesRef.current = [];
                          if (lookup) setLookup(null);
                          if (error) setError(null);
                        }}
                        onKeyDown={(e) => {
                          // El momento de cada tecla: así se reconoce al lector.
                          if (e.key.length === 1) {
                            keyTimesRef.current.push(e.timeStamp);
                          }
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleLookup();
                          }
                        }}
                        className="h-11 text-lg font-semibold tracking-wide"
                        disabled={looking || saving !== null}
                      />
                      <Button
                        className="h-11"
                        onClick={() => void handleLookup()}
                        disabled={!employeeNumber.trim() || busy}
                      >
                        {looking ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Search className="size-4" />
                        )}
                        Buscar
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {scanMode
                        ? 'Pasa por el lector de la caja el código de barras del reverso de tu credencial.'
                        : 'También sirve tu número del checador anterior.'}
                    </p>
                    {!lookup && (
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="mr-3 h-auto gap-1 p-0 text-xs"
                        onClick={() => {
                          setScanMode((v) => !v);
                          setError(null);
                          setEmployeeNumber('');
                          keyTimesRef.current = [];
                          focusNext('number');
                        }}
                        disabled={busy}
                      >
                        {scanMode ? (
                          <Keyboard className="size-3.5" />
                        ) : (
                          <ScanBarcode className="size-3.5" />
                        )}
                        {scanMode ? 'Teclear número' : 'Escanear mi credencial'}
                      </Button>
                    )}
                  </div>
                )}

                {lookup && (
                  <div className="space-y-1 rounded-lg border bg-muted/40 px-3 py-2.5">
                    <div className="flex items-center gap-3">
                      {shot && (
                        <div className="relative shrink-0">
                          <img
                            src={shot}
                            alt="Tu foto"
                            className="size-12 rounded-lg border object-cover"
                          />
                          {lookup.isBirthday && (
                            <PartyHat className="pointer-events-none absolute -top-4 left-1/2 w-6 -translate-x-1/2 -rotate-12" />
                          )}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-foreground">
                          {lookup.employee.name ??
                            lookup.employee.employeeNumber}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          No. {lookup.employee.employeeNumber}
                          {lookup.employee.branchName
                            ? ` · ${lookup.employee.branchName}`
                            : ''}
                        </div>
                      </div>
                    </div>
                    {byFace && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                          <ScanFace className="size-3.5 shrink-0" />
                          Te reconocimos por tu rostro
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 text-xs"
                            onClick={goToPhoto}
                            disabled={busy}
                          >
                            <RotateCcw className="size-3.5" />
                            Repetir foto
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 text-xs"
                            onClick={() =>
                              goToNumber(
                                'Teclea tu número de empleado o el del checador anterior.',
                              )
                            }
                            disabled={busy}
                          >
                            <UserX className="size-3.5" />
                            No soy yo
                          </Button>
                        </div>
                      </div>
                    )}
                    {byCredential && (
                      <div className="flex items-center gap-1 pt-1 text-[11px] font-semibold text-sky-700">
                        <ScanBarcode className="size-3.5 shrink-0" />
                        Leímos tu credencial
                      </div>
                    )}
                    {shot && !byFace && (
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-auto gap-1 p-0 text-xs"
                          onClick={goToPhoto}
                          disabled={busy}
                        >
                          <RotateCcw className="size-3.5" />
                          Repetir foto
                        </Button>
                      </div>
                    )}
                    {otherBranch && (
                      <div className="flex items-center gap-1 text-[11px] font-medium text-amber-700">
                        <AlertTriangle className="size-3 shrink-0" />
                        Registrado en otra sucursal — se permite checar aquí.
                      </div>
                    )}
                    <div className="text-[11px] text-muted-foreground">
                      {nothingLeft
                        ? 'Hoy ya no te queda nada por registrar.'
                        : lookup.lastEvent
                          ? splitMeals(lookup)
                            ? 'Toca el movimiento que sigue. Los que ya registraste hoy traen su hora; la comida la puedes repartir en varias salidas.'
                            : 'Toca el movimiento que sigue. Los que ya registraste hoy traen su hora.'
                          : 'Sin movimientos registrados hoy.'}
                    </div>
                  </div>
                )}

                {lookup && (
                  <div className="grid grid-cols-2 gap-2">
                    {EVENT_OPTIONS.map(({ type, label, Icon }) => {
                      // Las horas de ese paso hoy: una, o varias si es la
                      // comida repartida en varias salidas.
                      const hours = hoursToday[type] ?? [];
                      const can = canRegisterStep(lookup, type);
                      // Cerrado: ya se registró y no se puede registrar otra vez.
                      const closed = hours.length > 0 && !can;
                      const suggested = can && highlighted === type;
                      const note = type === 'break_in' ? mealNote : null;
                      return (
                        <Button
                          key={type}
                          variant={suggested ? 'default' : 'outline'}
                          className={cn(
                            'h-auto min-h-20 flex-col gap-1 rounded-xl py-2 text-sm font-semibold',
                            suggested &&
                              'ring-2 ring-primary/40 ring-offset-1',
                            // Paso cerrado por hoy: apagado, en verde y con su hora.
                            closed &&
                              'border-emerald-300 bg-emerald-50 text-emerald-800 disabled:opacity-100',
                          )}
                          disabled={!can || !canCheck || busy}
                          onClick={() => void handleRegister(type)}
                        >
                          {saving === type ? (
                            <Loader2 className="size-6 animate-spin" />
                          ) : closed ? (
                            <Check className="size-6" />
                          ) : (
                            <Icon className="size-6" />
                          )}
                          {label}
                          {hours.length > 0 ? (
                            <span
                              className={cn(
                                'flex flex-col items-center text-[11px] font-bold leading-tight tabular-nums',
                                !closed && !suggested && 'text-emerald-700',
                              )}
                            >
                              {hourRows(hours.map((h) => hour12(h))).map(
                                (row) => (
                                  <span key={row}>{row}</span>
                                ),
                              )}
                            </span>
                          ) : (
                            suggested && (
                              <span className="text-[10px] font-normal opacity-80">
                                sugerido
                              </span>
                            )
                          )}
                          {note && (
                            <span className="text-[10px] font-semibold leading-tight">
                              {note}
                            </span>
                          )}
                        </Button>
                      );
                    })}
                  </div>
                )}

                {lookup && !nothingLeft && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 gap-1 text-xs"
                      onClick={resetForNext}
                      disabled={busy}
                      title="Sirve para solo consultar lo que ya checaste"
                    >
                      <Ban className="size-3.5" />
                      Cancelar (no registra nada)
                    </Button>
                    {idleLeft !== null && (
                      <span className="text-[11px] font-medium text-amber-700">
                        Se cancela sola en {idleLeft} s si no eliges un
                        movimiento.
                      </span>
                    )}
                  </div>
                )}

                {nothingLeft && (
                  <Button variant="outline" size="sm" onClick={resetForNext}>
                    Listo — siguiente empleado
                  </Button>
                )}

                {effectiveMode === 'number' && !scanMode && !lookup && !error && !notice && (
                  <p className="text-xs text-muted-foreground">
                    Teclea tu número de empleado y presiona <b>Enter</b>. Luego
                    elige el movimiento: entrada, salida a comer, regreso o
                    salida.
                  </p>
                )}

                {error && (
                  <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                    <AlertTriangle className="mt-px size-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {(lookup || effectiveMode === 'photo') && !canCheck && !offline && (
                  <p className="text-[11px] font-medium text-amber-700">
                    La cámara todavía no enciende.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Guía de encuadre sobre la cámara: óvalo donde debe quedar el rostro,
 * sombreado fuera del área y una silueta de hombros. Es solo visual (no
 * detecta la cara): sirve para que la foto de asistencia salga siempre
 * centrada y de frente, que es lo que la fase 2 (reconocimiento facial)
 * va a necesitar. El viewBox 400x300 coincide con el contenedor 4:3, así que
 * el óvalo no se deforma.
 */
function FaceGuide() {
  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full"
      viewBox="0 0 400 300"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <mask id="pos-face-guide-mask">
          <rect width="400" height="300" fill="white" />
          <ellipse cx="200" cy="138" rx="80" ry="106" fill="black" />
        </mask>
      </defs>
      {/* Sombreado fuera del óvalo */}
      <rect width="400" height="300" fill="rgba(0,0,0,0.42)" mask="url(#pos-face-guide-mask)" />
      {/* Óvalo del rostro */}
      <ellipse
        cx="200"
        cy="138"
        rx="80"
        ry="106"
        fill="none"
        stroke="rgba(255,255,255,0.92)"
        strokeWidth="2.5"
        strokeDasharray="10 7"
      />
      {/* Hombros */}
      <path
        d="M88 300 C 118 238, 282 238, 312 300"
        fill="none"
        stroke="rgba(255,255,255,0.45)"
        strokeWidth="2.5"
        strokeDasharray="8 8"
      />
    </svg>
  );
}
