// staffToolsBridge.ts — Lado de la CAJA de la ventana «Herramientas»: es la dueña
// de la sesión de modo staff y se la presta a esa ventana (electron/staff-tools.ts).

import { useStaffSession } from '@/stores/staff-session.store';
import { refreshStaffToken } from './staffApi';
import { staffToolsFor, type StaffToolsSession } from './staffTools';

function currentSession(): StaffToolsSession | null {
  const { user, accessToken } = useStaffSession.getState();
  if (!user || !accessToken) return null;
  return { userId: user.id, fullName: user.fullName, accessToken };
}

/**
 * Abre las herramientas de quien está en modo staff (o las trae al frente).
 * Sin herramientas para su cuenta no abre nada. `focus` = la pidió con el botón.
 */
export async function openStaffTools({ focus }: { focus: boolean }): Promise<void> {
  const session = currentSession();
  if (!session || staffToolsFor(session.accessToken).length === 0) return;
  await window.toniclife.staffTools.open(session, focus);
}

/** Token nuevo para la ventana. Si la caja ya lo había renovado, se entrega ese. */
async function renew(staleToken: string): Promise<string | null> {
  const { accessToken } = useStaffSession.getState();
  if (accessToken && accessToken !== staleToken) return accessToken;
  return (await refreshStaffToken()) ? useStaffSession.getState().accessToken : null;
}

/** Se enciende una vez al abrir la caja. Devuelve cómo apagarlo. */
export function startStaffToolsBridge(): () => void {
  const tools = window.toniclife.staffTools;
  const push = () => void tools.sync(currentSession()).catch(() => undefined);
  // Si la caja se recargó, la sesión anterior ya no existe: la ventana se cierra.
  push();
  const stops = [
    useStaffSession.subscribe((now, before) => {
      if (now.accessToken !== before.accessToken || now.user !== before.user) push();
    }),
    tools.onRefreshRequest(renew),
    tools.onActivity(() => useStaffSession.getState().touch()),
  ];
  return () => stops.forEach((stop) => stop());
}
