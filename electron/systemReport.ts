// systemReport.ts - Inventario y rendimiento del equipo donde corre la caja (2.6.0).
//
// Pedido de Sistemas (8-dic-2026): «que podamos ver el rendimiento de la
// computadora donde está instalado el punto de venta, para saber si está bien
// o cambiarla… que diga los periféricos y si se puede su estatus (quiénes
// tienen bocinas, quiénes cámara), el almacenamiento, tipo de disco duro, vida
// útil, RAM, procesador, todo».
//
// Qué se junta:
//   - node:os            equipo, procesador, memoria, tiempo encendido, red.
//   - Electron `screen`  pantallas (resolución, escala, táctil).
//   - PowerShell (CIM)   marca/modelo/serie, módulos de RAM, discos (SSD/HDD,
//                        salud), volúmenes, cámaras, bocinas, micrófonos,
//                        impresoras, batería, red, Windows.
//   - Muestreo propio    uso de CPU y de memoria cada minuto mientras la caja
//                        está abierta (promedio y máximo): un solo instante no
//                        dice si el equipo va justo.
//
// Límites honestos:
//   - La caja se instala por usuario y NO corre como administrador. Windows
//     solo entrega el desgaste del SSD y las horas de uso (contadores de
//     fiabilidad) a un administrador: cuando no los da, del disco se reporta su
//     estado de salud (Healthy / Warning / Unhealthy), que sí es público.
//   - Un lector de código de barras se presenta como teclado: no se distingue.
//
// Nunca lanza: si PowerShell falla o tarda, se manda lo que sí se pudo leer.
// Solo lee; no cambia nada del equipo.

import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { app, screen } from 'electron';

const execFileAsync = promisify(execFile);

/** Lo que entrega PowerShell (forma libre: se normaliza en src/lib/systemReport.ts). */
export type RawWindowsInventory = Record<string, unknown>;

export interface RawSystemReport {
  /** Hora del equipo al juntar el reporte (ISO). */
  collectedAt: string;
  appVersion: string;
  platform: string;
  arch: string;
  hostname: string;
  osRelease: string;
  cpuModel: string;
  cpuLogical: number;
  cpuMhz: number;
  totalMemoryGb: number;
  freeMemoryGb: number;
  /** Segundos desde que arrancó Windows. */
  uptimeSeconds: number;
  displays: Array<{
    width: number;
    height: number;
    scale: number;
    primary: boolean;
    touch: boolean;
  }>;
  /** Uso mientras la caja ha estado abierta (null si aún no hay muestras). */
  performance: PerformanceStats | null;
  /** Inventario de Windows; null si no se pudo leer (o no es Windows). */
  windows: RawWindowsInventory | null;
  /** Por qué no hay inventario de Windows, si falló. */
  windowsError: string | null;
}

export interface PerformanceStats {
  samples: number;
  /** Minutos que cubren las muestras. */
  minutes: number;
  cpuAvgPct: number;
  cpuMaxPct: number;
  memAvgPct: number;
  memMaxPct: number;
}

// ============================================================================
// MUESTREO DE USO (CPU y memoria)
// ============================================================================

const SAMPLE_EVERY_MS = 60_000;
/** Tope de muestras en memoria (24 h): después se va descartando lo más viejo del promedio. */
const MAX_SAMPLES = 24 * 60;

interface CpuTimes {
  idle: number;
  total: number;
}

function readCpuTimes(): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

let sampler: NodeJS.Timeout | null = null;
let lastCpu: CpuTimes | null = null;
const cpuSamples: number[] = [];
const memSamples: number[] = [];
let firstSampleAt = 0;

function takeSample(): void {
  const now = readCpuTimes();
  if (lastCpu) {
    const total = now.total - lastCpu.total;
    const idle = now.idle - lastCpu.idle;
    if (total > 0) {
      const cpuPct = Math.max(0, Math.min(100, (1 - idle / total) * 100));
      const totalMem = os.totalmem();
      const memPct = totalMem > 0 ? (1 - os.freemem() / totalMem) * 100 : 0;
      cpuSamples.push(cpuPct);
      memSamples.push(Math.max(0, Math.min(100, memPct)));
      if (cpuSamples.length > MAX_SAMPLES) {
        cpuSamples.shift();
        memSamples.shift();
      }
      if (firstSampleAt === 0) firstSampleAt = Date.now();
    }
  }
  lastCpu = now;
}

/** Empieza a medir el uso del equipo (una lectura por minuto, sin costo apreciable). */
export function startSystemSampler(): void {
  if (sampler) return;
  lastCpu = readCpuTimes();
  sampler = setInterval(takeSample, SAMPLE_EVERY_MS);
  // No mantiene viva la app al cerrar.
  sampler.unref?.();
}

export function stopSystemSampler(): void {
  if (sampler) clearInterval(sampler);
  sampler = null;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Promedio y máximo de lo medido (pura: se prueba con arreglos). */
export function summarizeSamples(
  cpu: readonly number[],
  mem: readonly number[],
  minutes: number,
): PerformanceStats | null {
  const n = Math.min(cpu.length, mem.length);
  if (n === 0) return null;
  let cpuSum = 0;
  let memSum = 0;
  let cpuMax = 0;
  let memMax = 0;
  for (let i = 0; i < n; i += 1) {
    cpuSum += cpu[i];
    memSum += mem[i];
    if (cpu[i] > cpuMax) cpuMax = cpu[i];
    if (mem[i] > memMax) memMax = mem[i];
  }
  return {
    samples: n,
    minutes: Math.max(1, Math.round(minutes)),
    cpuAvgPct: round1(cpuSum / n),
    cpuMaxPct: round1(cpuMax),
    memAvgPct: round1(memSum / n),
    memMaxPct: round1(memMax),
  };
}

function currentPerformance(): PerformanceStats | null {
  const minutes = firstSampleAt ? (Date.now() - firstSampleAt) / 60_000 + 1 : 0;
  return summarizeSamples(cpuSamples, memSamples, minutes);
}

// ============================================================================
// INVENTARIO DE WINDOWS (PowerShell, solo lectura)
// ============================================================================

/** Un solo script: imprime UNA línea JSON. Cada bloque tolera fallar por separado. */
export const SYSTEM_INVENTORY_PS1 = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
function Txt($v) { if ($null -eq $v) { return $null }; return ([string]$v).Trim() }
function Num($v, $d) { if ($null -eq $v) { return $null }; try { return [math]::Round([double]$v, $d) } catch { return $null } }

$out = @{}

$cs = Get-CimInstance Win32_ComputerSystem
$bios = Get-CimInstance Win32_BIOS
$out.computer = @{
  manufacturer = Txt $cs.Manufacturer
  model = Txt $cs.Model
  serial = Txt $bios.SerialNumber
  biosVersion = Txt $bios.SMBIOSBIOSVersion
  biosDate = if ($bios.ReleaseDate) { $bios.ReleaseDate.ToString('yyyy-MM-dd') } else { $null }
  chassis = [int]$cs.PCSystemType
}

$os = Get-CimInstance Win32_OperatingSystem
$out.os = @{
  name = Txt $os.Caption
  version = Txt $os.Version
  build = Txt $os.BuildNumber
  arch = Txt $os.OSArchitecture
  installedOn = if ($os.InstallDate) { $os.InstallDate.ToString('yyyy-MM-dd') } else { $null }
  lastBoot = if ($os.LastBootUpTime) { $os.LastBootUpTime.ToUniversalTime().ToString('o') } else { $null }
}

$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$out.cpu = @{
  name = Txt $cpu.Name
  cores = [int]$cpu.NumberOfCores
  logical = [int]$cpu.NumberOfLogicalProcessors
  maxMhz = [int]$cpu.MaxClockSpeed
  loadPct = if ($null -ne $cpu.LoadPercentage) { [int]$cpu.LoadPercentage } else { $null }
}

$out.memoryModules = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object {
  @{ gb = Num ($_.Capacity / 1GB) 1; mhz = [int]$_.Speed; type = [int]$_.SMBIOSMemoryType; maker = Txt $_.Manufacturer }
})
$slots = (Get-CimInstance Win32_PhysicalMemoryArray | Measure-Object -Property MemoryDevices -Sum).Sum
$out.memorySlots = if ($slots) { [int]$slots } else { $null }

$rel = @{}
Get-PhysicalDisk | ForEach-Object {
  $r = $_ | Get-StorageReliabilityCounter
  if ($r) { $rel[[string]$_.DeviceId] = $r }
}
$out.disks = @(Get-PhysicalDisk | ForEach-Object {
  $r = $rel[[string]$_.DeviceId]
  @{
    name = Txt $_.FriendlyName
    media = Txt $_.MediaType
    bus = Txt $_.BusType
    health = Txt $_.HealthStatus
    status = Txt (($_.OperationalStatus | ForEach-Object { [string]$_ }) -join ', ')
    gb = Num ($_.Size / 1GB) 0
    wearPct = if ($r -and $null -ne $r.Wear) { [int]$r.Wear } else { $null }
    powerOnHours = if ($r -and $null -ne $r.PowerOnHours) { [int]$r.PowerOnHours } else { $null }
    temperatureC = if ($r -and $null -ne $r.Temperature -and $r.Temperature -gt 0) { [int]$r.Temperature } else { $null }
  }
})

$sysDrive = Txt $env:SystemDrive
$out.volumes = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
  @{ drive = Txt $_.DeviceID; gb = Num ($_.Size / 1GB) 1; freeGb = Num ($_.FreeSpace / 1GB) 1; system = ((Txt $_.DeviceID) -eq $sysDrive) }
})

$pnp = @(Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPClass -in @('Camera', 'Image', 'AudioEndpoint', 'Biometric') })
$out.cameras = @($pnp | Where-Object { $_.PNPClass -in @('Camera', 'Image') } | ForEach-Object {
  @{ name = Txt $_.Name; status = Txt $_.Status; errorCode = [int]$_.ConfigManagerErrorCode }
})
# Extremos de audio: {0.0.0.…} = salida (bocinas / audífonos), {0.0.1.…} = entrada (micrófono).
$out.speakers = @($pnp | Where-Object { $_.PNPClass -eq 'AudioEndpoint' -and $_.PNPDeviceID -like '*{0.0.0.*' } | ForEach-Object {
  @{ name = Txt $_.Name; status = Txt $_.Status; errorCode = [int]$_.ConfigManagerErrorCode }
})
$out.microphones = @($pnp | Where-Object { $_.PNPClass -eq 'AudioEndpoint' -and $_.PNPDeviceID -like '*{0.0.1.*' } | ForEach-Object {
  @{ name = Txt $_.Name; status = Txt $_.Status; errorCode = [int]$_.ConfigManagerErrorCode }
})
$out.biometric = @($pnp | Where-Object { $_.PNPClass -eq 'Biometric' } | ForEach-Object {
  @{ name = Txt $_.Name; status = Txt $_.Status; errorCode = [int]$_.ConfigManagerErrorCode }
})

$out.printers = @(Get-CimInstance Win32_Printer | ForEach-Object {
  @{
    name = Txt $_.Name
    driver = Txt $_.DriverName
    port = Txt $_.PortName
    isDefault = [bool]$_.Default
    offline = [bool]$_.WorkOffline
    status = [int]$_.PrinterStatus
    network = [bool]$_.Network
  }
})

$gpu = Get-CimInstance Win32_VideoController | Select-Object -First 1
$out.gpu = @{ name = Txt $gpu.Name; ramGb = Num ($gpu.AdapterRAM / 1GB) 1; driver = Txt $gpu.DriverVersion }

$out.network = @(Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
  @{ name = Txt $_.Name; description = Txt $_.InterfaceDescription; speed = Txt $_.LinkSpeed; medium = Txt $_.PhysicalMediaType }
})

$bat = Get-CimInstance Win32_Battery | Select-Object -First 1
$out.battery = if ($bat) { @{ chargePct = [int]$bat.EstimatedChargeRemaining; status = [int]$bat.BatteryStatus } } else { $null }

$out | ConvertTo-Json -Depth 5 -Compress
`;

const PS_TIMEOUT_MS = 45_000;

function ensureInventoryScript(): string {
  const dir = path.join(app.getPath('userData'), 'system-report');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'inventory.ps1');
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf-8') === SYSTEM_INVENTORY_PS1) {
      return file;
    }
  } catch {
    // se reescribe abajo
  }
  // BOM: Windows PowerShell 5 lee UTF-8 sin BOM como ANSI.
  fs.writeFileSync(file, '﻿' + SYSTEM_INVENTORY_PS1, 'utf-8');
  return file;
}

/** Saca el objeto JSON de la salida (tolera líneas de aviso antes o después). */
export function parseInventoryOutput(stdout: string): RawWindowsInventory | null {
  const start = stdout.indexOf('{');
  const end = stdout.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(stdout.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as RawWindowsInventory)
      : null;
  } catch {
    return null;
  }
}

async function readWindowsInventory(): Promise<{
  data: RawWindowsInventory | null;
  error: string | null;
}> {
  if (process.platform !== 'win32') return { data: null, error: 'no es Windows' };
  try {
    const ps1 = ensureInventoryScript();
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1],
      { timeout: PS_TIMEOUT_MS, windowsHide: true, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' },
    );
    const data = parseInventoryOutput(stdout);
    return data ? { data, error: null } : { data: null, error: 'salida ilegible' };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { data: null, error: message.replace(/\s+/g, ' ').slice(0, 200) };
  }
}

// ============================================================================
// REPORTE
// ============================================================================

let inFlight: Promise<RawSystemReport> | null = null;

/** Junta el reporte del equipo. Una sola corrida a la vez; nunca lanza. */
export function collectSystemReport(): Promise<RawSystemReport> {
  if (inFlight) return inFlight;
  inFlight = (async (): Promise<RawSystemReport> => {
    const cpus = os.cpus();
    let displays: RawSystemReport['displays'] = [];
    try {
      const primaryId = screen.getPrimaryDisplay().id;
      displays = screen.getAllDisplays().map((d) => ({
        width: Math.round(d.size.width * d.scaleFactor),
        height: Math.round(d.size.height * d.scaleFactor),
        scale: d.scaleFactor,
        primary: d.id === primaryId,
        touch: d.touchSupport === 'available',
      }));
    } catch {
      // sin pantallas legibles: se manda vacío
    }
    const windows = await readWindowsInventory();
    return {
      collectedAt: new Date().toISOString(),
      appVersion: app.getVersion(),
      platform: process.platform,
      arch: os.arch(),
      hostname: os.hostname(),
      osRelease: os.release(),
      cpuModel: cpus[0]?.model?.trim() ?? '',
      cpuLogical: cpus.length,
      cpuMhz: cpus[0]?.speed ?? 0,
      totalMemoryGb: round1(os.totalmem() / 1024 ** 3),
      freeMemoryGb: round1(os.freemem() / 1024 ** 3),
      uptimeSeconds: Math.round(os.uptime()),
      displays,
      performance: currentPerformance(),
      windows: windows.data,
      windowsError: windows.error,
    };
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
