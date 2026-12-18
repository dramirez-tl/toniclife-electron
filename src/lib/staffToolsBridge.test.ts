import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refreshStaffToken = vi.hoisted(() => vi.fn());
vi.mock('./staffApi', () => ({ refreshStaffToken }));

import { useStaffSession } from '@/stores/staff-session.store';
import { openStaffTools, startStaffToolsBridge } from './staffToolsBridge';

const token = (permissions: string[], n = 1) =>
  `x.${Buffer.from(JSON.stringify({ roles: ['call_center'], permissions, n })).toString('base64url')}.x`;
const WITH = token(['access_support:manage']);
const RENEWED = token(['access_support:manage'], 2);
const USER = { id: 'u-1', email: 'agente@ejemplo.test', fullName: 'Agente de Prueba' };

const tools = {
  open: vi.fn().mockResolvedValue(true),
  sync: vi.fn().mockResolvedValue(undefined),
  renew: null as null | ((stale: string) => Promise<string | null>),
  activity: null as null | (() => void),
  onRefreshRequest: vi.fn((cb) => ((tools.renew = cb), () => (tools.renew = null))),
  onActivity: vi.fn((cb) => ((tools.activity = cb), () => (tools.activity = null))),
};
const enter = (accessToken = WITH) =>
  useStaffSession.getState().start(USER, { accessToken, refreshToken: 'r' }, []);

let stop: () => void;
beforeEach(() => {
  vi.clearAllMocks();
  useStaffSession.getState().end();
  vi.stubGlobal('window', { toniclife: { staffTools: tools } });
  stop = startStaffToolsBridge();
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

describe('sesión prestada a la ventana de herramientas', () => {
  it('al arrancar sin modo staff avisa que no hay sesión (cierra una ventana huérfana)', () => {
    expect(tools.sync).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('manda la sesión al entrar, el token renovado y null al salir; nunca el refresh token', () => {
    enter();
    expect(tools.sync).toHaveBeenLastCalledWith({ userId: 'u-1', fullName: 'Agente de Prueba', accessToken: WITH });
    useStaffSession.getState().setTokens(RENEWED, 'r');
    expect(tools.sync.mock.lastCall?.[0]).toMatchObject({ accessToken: RENEWED });
    expect(JSON.stringify(tools.sync.mock.calls)).not.toContain('refreshToken');
    useStaffSession.getState().end();
    expect(tools.sync).toHaveBeenLastCalledWith(null);
  });

  it('moverse en la caja o cambiar de sucursal no manda nada', () => {
    enter();
    tools.sync.mockClear();
    useStaffSession.getState().touch();
    useStaffSession.getState().selectBranch({ id: 'b', code: '001', name: 'Centro' });
    expect(tools.sync).not.toHaveBeenCalled();
  });

  it('trabajar en la ventana cuenta como actividad de la caja', () => {
    enter();
    useStaffSession.setState({ lastActivityAt: 1 });
    tools.activity?.();
    expect(useStaffSession.getState().lastActivityAt).toBeGreaterThan(1);
  });
});

describe('token vencido', () => {
  it('lo renueva la caja', async () => {
    enter();
    refreshStaffToken.mockImplementation(async () => {
      useStaffSession.getState().setTokens(RENEWED, 'r');
      return true;
    });
    await expect(tools.renew?.(WITH)).resolves.toBe(RENEWED);
  });

  it('si la caja ya lo había renovado, entrega ese sin renovar otra vez', async () => {
    enter(RENEWED);
    await expect(tools.renew?.(WITH)).resolves.toBe(RENEWED);
    expect(refreshStaffToken).not.toHaveBeenCalled();
  });

  it('si ya no se puede renovar, no entrega nada', async () => {
    enter();
    refreshStaffToken.mockResolvedValue(false);
    await expect(tools.renew?.(WITH)).resolves.toBeNull();
  });
});

describe('abrir la ventana', () => {
  it('con permiso la abre; el foco depende de quién la pidió', async () => {
    enter();
    await openStaffTools({ focus: false });
    expect(tools.open).toHaveBeenCalledExactlyOnceWith(
      { userId: 'u-1', fullName: 'Agente de Prueba', accessToken: WITH },
      false,
    );
  });

  it('sin modo staff o sin permiso no abre nada', async () => {
    await openStaffTools({ focus: true });
    enter(token(['pos:read']));
    await openStaffTools({ focus: true });
    expect(tools.open).not.toHaveBeenCalled();
  });
});
