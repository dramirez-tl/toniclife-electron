// Reporte del equipo al servidor (2.6.0): hardware, periféricos y rendimiento de
// la computadora donde corre ESTA caja.
//
// Pedido de Sistemas (8-dic-2026): ver en el admin (módulo Sistemas) si cada
// equipo rinde bien o hay que cambiarlo: procesador, RAM, discos (tipo, salud,
// espacio), cámara, bocinas, micrófono, impresoras, pantalla, Windows y el uso
// de CPU y memoria mientras la caja está abierta.
//
// El proceso principal junta los datos crudos (electron/systemReport.ts) y aquí
// se dejan en una forma fija y acotada. Va por su propia ruta
// (POST /pos-licenses/system-report), igual que el reporte de cámaras: un
// servidor anterior no la tiene y el aviso simplemente no se guarda.

import { api } from './api';

// ============================================================================
// FORMA DEL REPORTE (la misma que lee la web en lib/pos-equipment.ts)
// ============================================================================

export interface ReportedDevice {
  name: string;
  /** Windows lo reporta funcionando (estado OK y sin código de error). */
  ok: boolean;
}

export interface ReportedDisk {
  name: string;
  /** SSD | HDD | '' si Windows no lo sabe. */
  type: string;
  /** SATA, NVMe, USB… */
  bus: string;
  /** Healthy | Warning | Unhealthy | '' */
  health: string;
  gb: number | null;
  /** Desgaste del SSD (0–100); null si Windows no lo entrega sin administrador. */
  wearPct: number | null;
  powerOnHours: number | null;
  temperatureC: number | null;
}

export interface ReportedVolume {
  drive: string;
  gb: number | null;
  freeGb: number | null;
  /** Es la unidad donde está Windows. */
  system: boolean;
}

export interface ReportedPrinter {
  name: string;
  port: string;
  isDefault: boolean;
  offline: boolean;
  /** Impresora de software (PDF, OneNote, fax, escritorio remoto). */
  virtual: boolean;
}

export interface SystemReportPayload {
  v: 1;
  collectedAt: string;
  appVersion: string;
  computer: {
    hostname: string;
    manufacturer: string;
    model: string;
    serial: string;
    /** desktop | laptop | other | '' */
    kind: string;
    biosDate: string;
  };
  os: {
    name: string;
    version: string;
    arch: string;
    installedOn: string;
    /** Horas desde que arrancó Windows. */
    uptimeHours: number;
  };
  cpu: { name: string; cores: number | null; logical: number; maxMhz: number | null };
  memory: {
    totalGb: number;
    freeGb: number;
    slots: number | null;
    modules: Array<{ gb: number | null; mhz: number | null; type: string }>;
  };
  disks: ReportedDisk[];
  volumes: ReportedVolume[];
  displays: Array<{ width: number; height: number; scale: number; primary: boolean; touch: boolean }>;
  gpu: string;
  cameras: ReportedDevice[];
  speakers: ReportedDevice[];
  microphones: ReportedDevice[];
  biometric: ReportedDevice[];
  printers: ReportedPrinter[];
  network: Array<{ name: string; speed: string; medium: string }>;
  battery: { chargePct: number | null } | null;
  performance: {
    samples: number;
    minutes: number;
    cpuAvgPct: number;
    cpuMaxPct: number;
    memAvgPct: number;
    memMaxPct: number;
  } | null;
  /** Por qué falta el inventario de Windows, si no se pudo leer. */
  inventoryError: string;
}

// ============================================================================
// NORMALIZACIÓN (pura)
// ============================================================================

const TEXT_MAX = 120;
const LIST_MAX = 12;

type Dict = Record<string, unknown>;

const isDict = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
const dict = (v: unknown): Dict => (isDict(v) ? v : {});
const list = (v: unknown): Dict[] =>
  (Array.isArray(v) ? v : isDict(v) ? [v] : []).filter(isDict).slice(0, LIST_MAX);

function text(v: unknown, max = TEXT_MAX): string {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  return String(v).replace(/\s+/g, ' ').trim().slice(0, max);
}

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

const nonNegative = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

const pct = (v: unknown): number | null => {
  const n = num(v);
  return n === null ? null : Math.max(0, Math.min(100, Math.round(n * 10) / 10));
};

/** Números de serie de relleno que ponen algunos fabricantes: no identifican nada. */
const PLACEHOLDER_SERIAL = /^(to be filled|default string|system serial|none|n\/?a|0+|123456789|not specified|unknown)/i;

function cleanSerial(v: unknown): string {
  const s = text(v, 60);
  return PLACEHOLDER_SERIAL.test(s) ? '' : s;
}

/** Win32_ComputerSystem.PCSystemType: 1 escritorio, 2 portátil, 3 estación de trabajo. */
function chassisKind(v: unknown): string {
  const n = num(v);
  if (n === 1 || n === 3) return 'desktop';
  if (n === 2) return 'laptop';
  return n === null ? '' : 'other';
}

/** SMBIOSMemoryType → nombre comercial. */
function memoryType(v: unknown): string {
  switch (num(v)) {
    case 20:
      return 'DDR';
    case 21:
      return 'DDR2';
    case 24:
      return 'DDR3';
    case 26:
      return 'DDR4';
    case 34:
      return 'DDR5';
    default:
      return '';
  }
}

function diskType(v: unknown): string {
  const s = text(v, 20).toUpperCase();
  if (s === 'SSD' || s === 'HDD') return s;
  if (s === 'SCM') return 'SSD';
  return '';
}

const VIRTUAL_PRINTER =
  /(onenote|xps document|print to pdf|\bpdf\b|\bfax\b|rustdesk|anydesk|teamviewer|send to|microsoft print)/i;
const VIRTUAL_PORT = /^(portprompt:|nul:|shrfax:|file:|xpsport:|onenote|microsoft\.office)/i;

function device(raw: Dict): ReportedDevice | null {
  const name = text(raw.name);
  if (!name) return null;
  const status = text(raw.status, 20).toUpperCase();
  const errorCode = num(raw.errorCode) ?? 0;
  return { name, ok: (status === 'OK' || status === '') && errorCode === 0 };
}

const devices = (v: unknown): ReportedDevice[] =>
  list(v)
    .map(device)
    .filter((d): d is ReportedDevice => d !== null);

/** Lo que entrega el proceso principal (electron/systemReport.ts), visto desde aquí. */
export interface RawSystemReportLike {
  collectedAt?: unknown;
  appVersion?: unknown;
  hostname?: unknown;
  cpuModel?: unknown;
  cpuLogical?: unknown;
  cpuMhz?: unknown;
  totalMemoryGb?: unknown;
  freeMemoryGb?: unknown;
  uptimeSeconds?: unknown;
  osRelease?: unknown;
  arch?: unknown;
  displays?: unknown;
  performance?: unknown;
  windows?: unknown;
  windowsError?: unknown;
}

/** Deja el reporte crudo en la forma fija que se manda al servidor. Nunca lanza. */
export function normalizeSystemReport(raw: RawSystemReportLike): SystemReportPayload {
  const win = dict(raw.windows);
  const computer = dict(win.computer);
  const os = dict(win.os);
  const cpu = dict(win.cpu);
  const perf = isDict(raw.performance) ? raw.performance : null;
  const battery = isDict(win.battery) ? win.battery : null;
  const uptimeSeconds = nonNegative(raw.uptimeSeconds) ?? 0;

  return {
    v: 1,
    collectedAt: text(raw.collectedAt, 40),
    appVersion: text(raw.appVersion, 30),
    computer: {
      hostname: text(raw.hostname, 80),
      manufacturer: text(computer.manufacturer, 80),
      model: text(computer.model, 80),
      serial: cleanSerial(computer.serial),
      kind: chassisKind(computer.chassis),
      biosDate: text(computer.biosDate, 12),
    },
    os: {
      name: text(os.name, 80) || `Windows ${text(raw.osRelease, 30)}`.trim(),
      version: text(os.version, 30) || text(raw.osRelease, 30),
      arch: text(os.arch, 20) || text(raw.arch, 20),
      installedOn: text(os.installedOn, 12),
      uptimeHours: Math.round((uptimeSeconds / 3600) * 10) / 10,
    },
    cpu: {
      name: text(cpu.name) || text(raw.cpuModel),
      cores: nonNegative(cpu.cores),
      logical: nonNegative(cpu.logical) ?? nonNegative(raw.cpuLogical) ?? 0,
      maxMhz: nonNegative(cpu.maxMhz) ?? nonNegative(raw.cpuMhz),
    },
    memory: {
      totalGb: nonNegative(raw.totalMemoryGb) ?? 0,
      freeGb: nonNegative(raw.freeMemoryGb) ?? 0,
      slots: nonNegative(win.memorySlots),
      modules: list(win.memoryModules).map((m) => ({
        gb: nonNegative(m.gb),
        mhz: nonNegative(m.mhz),
        type: memoryType(m.type),
      })),
    },
    disks: list(win.disks).map((d) => ({
      name: text(d.name),
      type: diskType(d.media),
      bus: text(d.bus, 20),
      health: text(d.health, 20),
      gb: nonNegative(d.gb),
      wearPct: pct(d.wearPct),
      powerOnHours: nonNegative(d.powerOnHours),
      temperatureC: nonNegative(d.temperatureC),
    })),
    volumes: list(win.volumes).map((v) => ({
      drive: text(v.drive, 8),
      gb: nonNegative(v.gb),
      freeGb: nonNegative(v.freeGb),
      system: v.system === true,
    })),
    displays: list(raw.displays).map((d) => ({
      width: nonNegative(d.width) ?? 0,
      height: nonNegative(d.height) ?? 0,
      scale: nonNegative(d.scale) ?? 1,
      primary: d.primary === true,
      touch: d.touch === true,
    })),
    gpu: text(dict(win.gpu).name),
    cameras: devices(win.cameras),
    speakers: devices(win.speakers),
    microphones: devices(win.microphones),
    biometric: devices(win.biometric),
    printers: list(win.printers)
      .map((p) => {
        const name = text(p.name);
        const port = text(p.port, 60);
        return {
          name,
          port,
          isDefault: p.isDefault === true,
          // PrinterStatus 7 = fuera de línea.
          offline: p.offline === true || num(p.status) === 7,
          virtual: VIRTUAL_PRINTER.test(name) || VIRTUAL_PRINTER.test(text(p.driver)) || VIRTUAL_PORT.test(port),
        };
      })
      .filter((p) => p.name !== ''),
    network: list(win.network).map((n) => ({
      name: text(n.description) || text(n.name),
      speed: text(n.speed, 30),
      medium: text(n.medium, 40),
    })),
    battery: battery ? { chargePct: pct(battery.chargePct) } : null,
    performance: perf
      ? {
          samples: nonNegative(perf.samples) ?? 0,
          minutes: nonNegative(perf.minutes) ?? 0,
          cpuAvgPct: pct(perf.cpuAvgPct) ?? 0,
          cpuMaxPct: pct(perf.cpuMaxPct) ?? 0,
          memAvgPct: pct(perf.memAvgPct) ?? 0,
          memMaxPct: pct(perf.memMaxPct) ?? 0,
        }
      : null,
    inventoryError: text(raw.windowsError, 200),
  };
}

// ============================================================================
// LECTURA Y ENVÍO
// ============================================================================

/** Lee el equipo por el proceso principal. null = esta versión no lo permite o falló. */
export async function readSystemReport(): Promise<SystemReportPayload | null> {
  try {
    const bridge = window.toniclife?.system;
    if (!bridge?.report) return null;
    return normalizeSystemReport(await bridge.report());
  } catch {
    return null;
  }
}

/** Manda el reporte. true = el servidor lo guardó. Nunca lanza. */
export async function sendSystemReport(report: SystemReportPayload): Promise<boolean> {
  try {
    await api.post('/pos-licenses/system-report', { report });
    return true;
  } catch {
    // Sin red, o un servidor que aún no tiene la ruta: se reintenta después.
    return false;
  }
}
