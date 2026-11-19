import { beforeEach, describe, expect, it, vi } from 'vitest';

// Guardar y restaurar el modo staff a través de «Reiniciar y actualizar», de punta a punta, con
// el puente de Electron y el API de mentiras (nada toca disco ni red).

const apiGet = vi.fn();
vi.mock('./api', () => ({
  api: { get: (...args: unknown[]) => apiGet(...args), post: vi.fn() },
  onStaffTokenExpired: vi.fn(),
  setStaffToken: vi.fn(),
}));

import { staffRestoreAfterUpdate, staffSaveHandoffForUpdate } from './staffApi';
import { STAFF_HANDOFF_MAX_AGE_MS } from './staffHandoff';
import { STAFF_IDLE_TIMEOUT_MS } from './staffIdle';
import { useStaffSession } from '@/stores/staff-session.store';

const LICENSE = 'lic-terminal-1';
const BRANCH = { id: 'b-428', code: '428', name: 'MX INDIOS VERDES TL' };
const OTHER = { id: 'b-254', code: '254', name: 'Irapuato Alvaro Obregon TL' };
const USER = { id: 'u-1', email: 'persona@ejemplo.com', fullName: 'Persona de Sistemas', roleCode: 'sistemas' };
const TOKENS = { accessToken: 'acceso-1', refreshToken: 'refresco-1' };

/** Disco de mentiras: guarda lo último y leerlo lo borra, como el de verdad. */
let disk: unknown = null;
const bridge = {
  save: vi.fn(async (payload: unknown) => {
    disk = JSON.parse(JSON.stringify(payload));
    return true;
  }),
  take: vi.fn(async () => {
    const value = disk;
    disk = null;
    return value;
  }),
  clear: vi.fn(async () => {
    disk = null;
  }),
};

function enterStaff(lastActivityAt = Date.now()) {
  const store = useStaffSession.getState();
  store.start(USER, TOKENS, [BRANCH, OTHER]);
  store.selectBranch(BRANCH);
  useStaffSession.setState({ lastActivityAt });
}

/** Simula el reinicio: la memoria se pierde, el disco no. */
function restart() {
  useStaffSession.getState().end();
}

function serverError(status: number) {
  return Object.assign(new Error(`HTTP ${status}`), { isAxiosError: true, response: { status, data: {} } });
}

beforeEach(() => {
  disk = null;
  apiGet.mockReset();
  bridge.save.mockClear();
  bridge.take.mockClear();
  bridge.clear.mockClear();
  useStaffSession.getState().end();
  (globalThis as unknown as { window: unknown }).window = { toniclife: { staffHandoff: bridge } };
});

describe('antes de reiniciar para actualizar', () => {
  it('con el modo staff abierto guarda el relevo', async () => {
    enterStaff();
    await staffSaveHandoffForUpdate(LICENSE);
    expect(bridge.save).toHaveBeenCalledTimes(1);
    expect(disk).toMatchObject({
      v: 1,
      terminalLicenseId: LICENSE,
      accessToken: 'acceso-1',
      refreshToken: 'refresco-1',
      selectedBranch: BRANCH,
    });
  });

  it('sin modo staff no guarda nada y borra cualquier relevo viejo', async () => {
    disk = { viejo: true };
    await staffSaveHandoffForUpdate(LICENSE);
    expect(bridge.save).not.toHaveBeenCalled();
    expect(bridge.clear).toHaveBeenCalledTimes(1);
    expect(disk).toBeNull();
  });

  it('si el puente falla, la actualización no se frena', async () => {
    enterStaff();
    bridge.save.mockRejectedValueOnce(new Error('sin disco'));
    await expect(staffSaveHandoffForUpdate(LICENSE)).resolves.toBeUndefined();
  });
});

describe('al volver a abrir', () => {
  it('restaura la misma cuenta, la misma sucursal y el MISMO último movimiento', async () => {
    const lastActivityAt = Date.now() - 3 * 60_000;
    enterStaff(lastActivityAt);
    await staffSaveHandoffForUpdate(LICENSE);
    restart();
    apiGet.mockResolvedValueOnce({ data: [BRANCH, OTHER] });

    const branch = await staffRestoreAfterUpdate(LICENSE);

    expect(branch).toEqual(BRANCH);
    const st = useStaffSession.getState();
    expect(st.isActive()).toBe(true);
    expect(st.user?.id).toBe('u-1');
    expect(st.refreshToken).toBe('refresco-1');
    expect(st.selectedBranch).toEqual(BRANCH);
    expect(st.lastActivityAt).toBe(lastActivityAt);
    expect(apiGet).toHaveBeenCalledWith('/pos/staff/branches');
  });

  it('el relevo es de un solo uso: leerlo lo borra', async () => {
    enterStaff();
    await staffSaveHandoffForUpdate(LICENSE);
    restart();
    apiGet.mockResolvedValue({ data: [BRANCH] });
    expect(await staffRestoreAfterUpdate(LICENSE)).toEqual(BRANCH);
    expect(disk).toBeNull();
    restart();
    expect(await staffRestoreAfterUpdate(LICENSE)).toBeNull();
    expect(useStaffSession.getState().isActive()).toBe(false);
  });

  it('sin relevo (cierre normal de la app) no restaura ni consulta al servidor', async () => {
    expect(await staffRestoreAfterUpdate(LICENSE)).toBeNull();
    expect(apiGet).not.toHaveBeenCalled();
    expect(useStaffSession.getState().user).toBeNull();
  });

  it('caducado, de otra terminal o ya inactivo: no se restaura', async () => {
    enterStaff();
    await staffSaveHandoffForUpdate(LICENSE);
    const saved = disk as { savedAt: number };

    restart();
    disk = { ...saved, savedAt: Date.now() - STAFF_HANDOFF_MAX_AGE_MS - 1_000 };
    expect(await staffRestoreAfterUpdate(LICENSE)).toBeNull();

    disk = { ...saved };
    expect(await staffRestoreAfterUpdate('otra-licencia')).toBeNull();

    disk = { ...saved, lastActivityAt: Date.now() - STAFF_IDLE_TIMEOUT_MS - 1_000 };
    expect(await staffRestoreAfterUpdate(LICENSE)).toBeNull();

    expect(apiGet).not.toHaveBeenCalled();
    expect(useStaffSession.getState().user).toBeNull();
  });

  it('si el servidor ya no deja operar a esa cuenta, la sesión se cierra', async () => {
    enterStaff();
    await staffSaveHandoffForUpdate(LICENSE);
    restart();
    apiGet.mockRejectedValueOnce(serverError(403));
    expect(await staffRestoreAfterUpdate(LICENSE)).toBeNull();
    expect(useStaffSession.getState().user).toBeNull();
  });

  it('si ya no tiene asignada esa sucursal, se cierra (no opera otra a ciegas)', async () => {
    enterStaff();
    await staffSaveHandoffForUpdate(LICENSE);
    restart();
    apiGet.mockResolvedValueOnce({ data: [OTHER] });
    expect(await staffRestoreAfterUpdate(LICENSE)).toBeNull();
    expect(useStaffSession.getState().user).toBeNull();
  });

  it('sin conexión al volver: se conserva tal cual, como si no se hubiera reiniciado', async () => {
    enterStaff();
    await staffSaveHandoffForUpdate(LICENSE);
    restart();
    apiGet.mockRejectedValueOnce(Object.assign(new Error('Network Error'), { isAxiosError: true }));
    expect(await staffRestoreAfterUpdate(LICENSE)).toEqual(BRANCH);
    expect(useStaffSession.getState().isActive()).toBe(true);
  });

  it('si alguien ya entró al modo staff mientras tanto, manda esa sesión', async () => {
    enterStaff();
    await staffSaveHandoffForUpdate(LICENSE);
    restart();
    const store = useStaffSession.getState();
    store.start({ ...USER, id: 'u-2', email: 'otra@ejemplo.com' }, { accessToken: 'a2', refreshToken: 'r2' }, [OTHER]);
    store.selectBranch(OTHER);
    expect(await staffRestoreAfterUpdate(LICENSE)).toBeNull();
    expect(useStaffSession.getState().user?.id).toBe('u-2');
    expect(apiGet).not.toHaveBeenCalled();
  });
});
