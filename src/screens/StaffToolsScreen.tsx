// StaffToolsScreen.tsx — Ventana «Herramientas» del modo staff (Call Center, 16-dic-2026).
//
// Vive aparte de la caja para atender una llamada sin soltar la venta. No inicia
// sesión: trabaja con la de quien entró al modo staff, que le presta la caja
// (lib/staffToolsBridge.ts). Al salir del modo staff la ventana se cierra sola.

import { useEffect, useState, type ComponentType } from 'react';
import { LifeBuoy, type LucideIcon } from 'lucide-react';
import { AccessSupportTool } from '@/components/tools/access-support/AccessSupportTool';
import { Toaster } from '@/components/ui/sonner';
import { onStaffTokenExpired, setStaffToken } from '@/lib/api';
import { staffToolsFor, type StaffToolId, type StaffToolsSession } from '@/lib/staffTools';
import { cn } from '@/lib/utils';

const SCREENS: Record<StaffToolId, { icon: LucideIcon; Screen: ComponentType }> = {
  'access-support': { icon: LifeBuoy, Screen: AccessSupportTool },
};

/** Cada cuánto se le avisa a la caja que aquí se está trabajando. */
const ACTIVITY_EVERY_MS = 20_000;

/** La sesión que presta la caja; null mientras llega. */
function useBorrowedSession(): StaffToolsSession | null {
  const [session, setSession] = useState<StaffToolsSession | null>(null);

  useEffect(() => {
    const tools = window.toniclife.staffTools;
    let current = '';
    const use = (accessToken: string) => {
      current = accessToken;
      setStaffToken(accessToken);
    };
    const receive = (next: StaffToolsSession | null) => {
      if (!next) return;
      use(next.accessToken);
      setSession(next);
    };
    // Token vencido: lo renueva la caja, dueña de la sesión.
    onStaffTokenExpired(async () => {
      const fresh = await tools.refresh(current);
      if (fresh) use(fresh);
      return !!fresh;
    });
    const stop = tools.onSession(receive);
    void tools.getSession().then(receive);
    return () => {
      stop();
      onStaffTokenExpired(null);
      setStaffToken(null);
    };
  }, []);

  return session;
}

/** Trabajar aquí cuenta como actividad: la caja no cierra el modo staff por inactividad. */
function useActivityReport(): void {
  useEffect(() => {
    let last = 0;
    const report = () => {
      if (Date.now() - last < ACTIVITY_EVERY_MS) return;
      last = Date.now();
      void window.toniclife.staffTools.activity();
    };
    window.addEventListener('pointerdown', report);
    window.addEventListener('keydown', report);
    return () => {
      window.removeEventListener('pointerdown', report);
      window.removeEventListener('keydown', report);
    };
  }, []);
}

export function StaffToolsScreen() {
  const session = useBorrowedSession();
  useActivityReport();
  const [chosen, setChosen] = useState<StaffToolId | null>(null);

  useEffect(() => {
    document.title = 'Herramientas · Tonic Life POS';
  }, []);

  if (!session) return <div className="h-full bg-background" />;

  const tools = staffToolsFor(session.accessToken);
  const active = tools.find((t) => t.id === chosen) ?? tools[0];
  const Active = active ? SCREENS[active.id].Screen : null;

  return (
    <div className="flex h-full flex-col bg-background">
      <header className="flex h-12 shrink-0 items-center gap-4 bg-violet-700 px-4 text-white">
        <nav className="flex items-center gap-1" aria-label="Herramientas">
          {tools.map((tool) => {
            const { icon: Icon } = SCREENS[tool.id];
            const current = tool.id === active?.id;
            return (
              <button
                key={tool.id}
                type="button"
                aria-current={current ? 'page' : undefined}
                onClick={() => setChosen(tool.id)}
                className={cn(
                  'flex h-8 cursor-pointer items-center gap-2 rounded-md px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-white/70',
                  current ? 'bg-white/15' : 'text-white/80 hover:bg-white/10',
                )}
              >
                <Icon className="size-4" /> {tool.label}
              </button>
            );
          })}
        </nav>
        <span className="ml-auto truncate text-xs text-white/80">{session.fullName}</span>
      </header>
      <div className="min-h-0 flex-1">
        {Active ? (
          <Active />
        ) : (
          <p className="p-8 text-sm text-muted-foreground">
            Tu cuenta ya no tiene herramientas disponibles. Sal del modo staff y vuelve a entrar.
          </p>
        )}
      </div>
      <Toaster />
    </div>
  );
}
