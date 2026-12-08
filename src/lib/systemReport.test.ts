// La caja reporta el estado de su equipo (8-dic-2026, Sistemas: «ver el
// rendimiento de la computadora donde está instalado el punto de venta, para
// saber si está bien o cambiarla… periféricos, almacenamiento, tipo de disco,
// vida útil, RAM, procesador, todo»).
import { describe, expect, it } from 'vitest';
import { normalizeSystemReport } from './systemReport';
import { systemReportDue } from '../hooks/useSystemReport';

/** Como lo entrega el proceso principal en una caja con Windows. */
const RAW = {
  collectedAt: '2026-12-08T22:10:00.000Z',
  appVersion: '2.6.0',
  hostname: 'CAJA-EJEMPLO-01',
  cpuModel: 'CPU de respaldo',
  cpuLogical: 4,
  cpuMhz: 2400,
  totalMemoryGb: 7.9,
  freeMemoryGb: 2.1,
  uptimeSeconds: 93_600,
  osRelease: '10.0.19045',
  arch: 'x64',
  displays: [{ width: 1920, height: 1080, scale: 1, primary: true, touch: false }],
  performance: { samples: 120, minutes: 121, cpuAvgPct: 31.26, cpuMaxPct: 97.4, memAvgPct: 71, memMaxPct: 88.8 },
  windowsError: null,
  windows: {
    computer: { manufacturer: ' Marca  Ejemplo ', model: 'Modelo 3020', serial: 'ABC1234', chassis: 1, biosDate: '2019-05-02' },
    os: { name: 'Microsoft Windows 10 Pro', version: '10.0.19045', arch: '64 bits', installedOn: '2021-03-15' },
    cpu: { name: 'Intel(R) Core(TM) i3-4160 CPU @ 3.60GHz', cores: 2, logical: 4, maxMhz: 3600 },
    memorySlots: 2,
    memoryModules: [
      { gb: 4, mhz: 1600, type: 24 },
      { gb: 4, mhz: 1600, type: 24 },
    ],
    disks: [
      { name: 'DISCO EJEMPLO 500GB', media: 'HDD', bus: 'SATA', health: 'Healthy', gb: 466, wearPct: null, powerOnHours: null, temperatureC: null },
      { name: 'SSD EJEMPLO', media: 'SSD', bus: 'NVMe', health: 'Warning', gb: 238, wearPct: 12, powerOnHours: 8400, temperatureC: 41 },
    ],
    volumes: [
      { drive: 'C:', gb: 465.1, freeGb: 31.4, system: true },
      { drive: 'D:', gb: 237.9, freeGb: 200, system: false },
    ],
    cameras: [{ name: 'USB2.0 HD UVC WebCam', status: 'OK', errorCode: 0 }],
    speakers: [{ name: 'Altavoces (Audio de ejemplo)', status: 'OK', errorCode: 0 }],
    microphones: [{ name: 'Micrófono (Audio de ejemplo)', status: 'Error', errorCode: 22 }],
    biometric: [],
    printers: [
      { name: 'EPSON TM-T20III Receipt', driver: 'EPSON TM-T20III', port: 'USB001', isDefault: true, offline: false, status: 3, network: false },
      { name: 'Microsoft Print to PDF', driver: 'Microsoft Print To PDF', port: 'PORTPROMPT:', isDefault: false, offline: false, status: 3, network: false },
      { name: 'Impresora apagada', driver: 'Genérica', port: 'USB002', isDefault: false, offline: false, status: 7, network: false },
    ],
    gpu: { name: 'Intel(R) HD Graphics 4400', ramGb: 1 },
    network: [{ name: 'Ethernet', description: 'Realtek PCIe GbE Family Controller', speed: '1 Gbps', medium: '802.3' }],
    battery: null,
  },
};

describe('normalizeSystemReport', () => {
  it('una caja con Windows: equipo, procesador, memoria, discos, periféricos y uso', () => {
    const r = normalizeSystemReport(RAW);
    expect(r.v).toBe(1);
    expect(r.computer).toEqual({
      hostname: 'CAJA-EJEMPLO-01',
      manufacturer: 'Marca Ejemplo',
      model: 'Modelo 3020',
      serial: 'ABC1234',
      kind: 'desktop',
      biosDate: '2019-05-02',
    });
    expect(r.os).toEqual({ name: 'Microsoft Windows 10 Pro', version: '10.0.19045', arch: '64 bits', installedOn: '2021-03-15', uptimeHours: 26 });
    expect(r.cpu).toEqual({ name: 'Intel(R) Core(TM) i3-4160 CPU @ 3.60GHz', cores: 2, logical: 4, maxMhz: 3600 });
    expect(r.memory).toEqual({
      totalGb: 7.9,
      freeGb: 2.1,
      slots: 2,
      modules: [
        { gb: 4, mhz: 1600, type: 'DDR3' },
        { gb: 4, mhz: 1600, type: 'DDR3' },
      ],
    });
    expect(r.disks.map((d) => [d.type, d.bus, d.health, d.gb, d.wearPct, d.powerOnHours])).toEqual([
      ['HDD', 'SATA', 'Healthy', 466, null, null],
      ['SSD', 'NVMe', 'Warning', 238, 12, 8400],
    ]);
    expect(r.volumes[0]).toEqual({ drive: 'C:', gb: 465.1, freeGb: 31.4, system: true });
    expect(r.displays).toEqual([{ width: 1920, height: 1080, scale: 1, primary: true, touch: false }]);
    expect(r.gpu).toBe('Intel(R) HD Graphics 4400');
    expect(r.network).toEqual([{ name: 'Realtek PCIe GbE Family Controller', speed: '1 Gbps', medium: '802.3' }]);
    expect(r.battery).toBeNull();
    expect(r.performance).toEqual({ samples: 120, minutes: 121, cpuAvgPct: 31.3, cpuMaxPct: 97.4, memAvgPct: 71, memMaxPct: 88.8 });
    expect(r.inventoryError).toBe('');
  });

  it('periféricos: quién tiene cámara y bocinas, y cuál reporta falla', () => {
    const r = normalizeSystemReport(RAW);
    expect(r.cameras).toEqual([{ name: 'USB2.0 HD UVC WebCam', ok: true }]);
    expect(r.speakers).toEqual([{ name: 'Altavoces (Audio de ejemplo)', ok: true }]);
    // Windows marca el micrófono con error: existe pero no funciona.
    expect(r.microphones).toEqual([{ name: 'Micrófono (Audio de ejemplo)', ok: false }]);
    expect(r.biometric).toEqual([]);
  });

  it('impresoras: separa las de software y marca la que está fuera de línea', () => {
    const r = normalizeSystemReport(RAW);
    expect(r.printers.map((p) => [p.name, p.virtual, p.offline, p.isDefault])).toEqual([
      ['EPSON TM-T20III Receipt', false, false, true],
      ['Microsoft Print to PDF', true, false, false],
      ['Impresora apagada', false, true, false],
    ]);
  });

  it('sin el inventario de Windows manda lo que sí sabe Node y dice por qué falta', () => {
    const r = normalizeSystemReport({ ...RAW, windows: null, windowsError: 'Command failed:   timeout' });
    expect(r.computer).toEqual({ hostname: 'CAJA-EJEMPLO-01', manufacturer: '', model: '', serial: '', kind: '', biosDate: '' });
    expect(r.cpu).toEqual({ name: 'CPU de respaldo', cores: null, logical: 4, maxMhz: 2400 });
    expect(r.os.name).toBe('Windows 10.0.19045');
    expect(r.os.arch).toBe('x64');
    expect(r.memory.totalGb).toBe(7.9);
    expect(r.disks).toEqual([]);
    expect(r.cameras).toEqual([]);
    expect(r.inventoryError).toBe('Command failed: timeout');
  });

  it('PowerShell entrega un objeto suelto cuando solo hay uno: se trata como lista de uno', () => {
    const r = normalizeSystemReport({
      ...RAW,
      windows: { ...RAW.windows, disks: RAW.windows.disks[0], cameras: RAW.windows.cameras[0] },
    });
    expect(r.disks).toHaveLength(1);
    expect(r.cameras).toEqual([{ name: 'USB2.0 HD UVC WebCam', ok: true }]);
  });

  it('acota y limpia: series de relleno, textos largos, listas enormes y basura', () => {
    const r = normalizeSystemReport({
      ...RAW,
      hostname: 'x'.repeat(500),
      performance: 'no es un objeto',
      windows: {
        ...RAW.windows,
        computer: { manufacturer: 'M', model: 'X', serial: 'To be filled by O.E.M.', chassis: 2 },
        cameras: Array.from({ length: 40 }, (_, i) => ({ name: `Cámara ${i}`, status: 'OK', errorCode: 0 })),
        disks: [{ name: 'D', media: 'Unspecified', bus: 'USB', health: 'Healthy', gb: -5, wearPct: 250 }],
        printers: [{ name: '', port: 'USB001' }, 'basura', null],
        battery: { chargePct: 180, status: 2 },
      },
    });
    expect(r.computer.hostname).toHaveLength(80);
    expect(r.computer.serial).toBe('');
    expect(r.computer.kind).toBe('laptop');
    expect(r.cameras).toHaveLength(12);
    expect(r.disks[0]).toMatchObject({ type: '', gb: null, wearPct: 100 });
    expect(r.printers).toEqual([]);
    expect(r.battery).toEqual({ chargePct: 100 });
    expect(r.performance).toBeNull();
  });

  it('nunca lanza con un reporte vacío', () => {
    const r = normalizeSystemReport({});
    expect(r.v).toBe(1);
    expect(r.cpu.logical).toBe(0);
    expect(r.disks).toEqual([]);
    expect(r.performance).toBeNull();
  });
});

describe('systemReportDue', () => {
  const HOUR = 60 * 60_000;
  it('la primera vez manda; después, cada 3 horas', () => {
    expect(systemReportDue(1_000, null)).toBe(true);
    expect(systemReportDue(10 * HOUR, 10 * HOUR - 2 * HOUR)).toBe(false);
    expect(systemReportDue(10 * HOUR, 10 * HOUR - 3 * HOUR)).toBe(true);
  });
});
