// App.tsx - Router minimo del POS Electron.
//
// Estados:
//   - 'loading'      : leyendo sesion + computando fingerprint + validando.
//   - 'activation'   : pantalla inicial de captura de clave.
//   - 'conflict'     : la licencia ya esta en otro equipo (409).
//   - 'pos'          : terminal activa, mostrando POS (placeholder en fase 3).
//
// Flujo al arranque:
//   1) Computar hardware fingerprint.
//   2) Cargar sesion guardada (si existe).
//   3) Si hay sesion: llamar GET /pos-licenses/me para revalidar contra server.
//      - 200 OK    -> state='pos' con info actualizada.
//      - 401/403   -> sesion invalida (revoked/hardware-mismatch/expired) ->
//                     clear + state='activation'.
//      - network   -> mantener sesion local (modo "online-cuando-puedas"),
//                     mostrar POS pero seguir intentando heartbeat.
//   4) Si no hay sesion: state='activation' directo.
//
// Heartbeat: cada 60s mientras estemos en 'pos'. Si falla con 'invalid',
// hace logout. Si falla con 'network-error', ignora (no cortar la terminal
// por una caida transitoria del backend).

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LogoMark } from '@/components/LogoMark';
import type {
  ActivationResponse,
  HardwareFingerprint,
  LicenseConflictPayload,
  StoredSession,
} from '@/types';
import { setDeviceToken, onApiUnauthorized } from '@/lib/api';
import {
  staffLogout,
  staffRestoreAfterUpdate,
  staffSaveHandoffForUpdate,
} from '@/lib/staffApi';
import { startStaffToolsBridge } from '@/lib/staffToolsBridge';
import {
  validateLicense,
  heartbeat as sendHeartbeat,
  selfDeactivate,
} from '@/lib/activation';
import { ActivationScreen } from '@/screens/ActivationScreen';
import { LicenseConflictScreen } from '@/screens/LicenseConflictScreen';
import { PosScreen } from '@/screens/PosScreen';
import { InventoryLockScreen } from '@/screens/InventoryLockScreen';
import { InventoryPauseOutline } from '@/components/pos/InventoryPauseStrip';
import {
  NO_INVENTORY_PAUSE,
  normalizeInventoryPause,
  sameInventoryPause,
  type PosInventoryPauseState,
} from '@/lib/inventoryPause';
import { UpdateRequiredScreen } from '@/screens/UpdateRequiredScreen';
import { connectPosSocket, disconnectPosSocket, type PosLockState } from '@/lib/posSocket';
import { Toaster } from '@/components/ui/sonner';
import { usePosCartStore } from '@/stores/pos-cart.store';
import { APP_VERSION } from '@/lib/version';
import { useCameraReport } from '@/hooks/useCameraReport';
import { useSystemReport } from '@/hooks/useSystemReport';

type AppState =
  | { kind: 'loading' }
  | { kind: 'activation' }
  | { kind: 'conflict'; conflict: LicenseConflictPayload }
  | { kind: 'pos'; session: StoredSession };

/** Estado del interruptor global de operación del POS (liberado/bloqueado). */
type PosOperations = {
  enabled: boolean;
  message: string | null;
  /** Facturación habilitada en esta terminal (piloto doble captura). */
  invoicingEnabled: boolean;
  /** Checador de asistencia habilitado en esta terminal (rollout por terminal). */
  attendanceEnabled: boolean;
  /** El Checador de esta caja reconoce por el rostro (se enciende caja por
   *  caja desde el admin; apagado = se checa con número, como siempre). */
  faceRecognitionEnabled: boolean;
};

const HEARTBEAT_INTERVAL_MS = 60_000; // 60s

/**
 * Si la app viene de «Reiniciar y actualizar» con el modo staff abierto, lo deja
 * como estaba (lib/staffHandoff.ts). No bloquea el arranque y, si no hay nada
 * que restaurar, no hace nada.
 */
function restoreStaffAfterUpdate(terminalLicenseId: string): void {
  void staffRestoreAfterUpdate(terminalLicenseId)
    .then((branch) => {
      if (!branch) return;
      toast.success(
        `Modo staff restaurado tras la actualización — sucursal ${branch.code} — ${branch.name}`,
      );
    })
    .catch(() => undefined);
}

export function App() {
  const [state, setState] = useState<AppState>({ kind: 'loading' });
  const [hardware, setHardware] = useState<HardwareFingerprint | null>(null);
  const [windowTitle, setWindowTitle] = useState('Tonic Life POS');
  const [lock, setLock] = useState<PosLockState>({ locked: false, message: null });
  // Pausa de inventario para auditoría (2.6.0): solo pinta el contorno y la
  // franja naranja; la caja vende igual (el congelado lo hace el servidor).
  const [inventoryPause, setInventoryPause] = useState<PosInventoryPauseState>(NO_INVENTORY_PAUSE);
  const applyInventoryPause = useCallback((raw: unknown) => {
    const next = normalizeInventoryPause(raw);
    setInventoryPause((prev) => (sameInventoryPause(prev, next) ? prev : next));
  }, []);
  // Interruptor de liberación del POS. Default BLOQUEADO: una terminal recién
  // activada no debe operar hasta que el server confirme que está liberada.
  const [posOps, setPosOps] = useState<PosOperations>({
    enabled: false,
    message: null,
    // Default facturación ON: solo se apaga si el server lo indica (piloto).
    invoicingEnabled: true,
    // Default apagado: solo se prende si el server lo indica (rollout por terminal).
    attendanceEnabled: false,
    faceRecognitionEnabled: false,
  });
  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const queryClient = useQueryClient();

  // La ventana «Herramientas» del modo staff trabaja con la sesión de esta caja.
  useEffect(() => startStaffToolsBridge(), []);

  // ------------------------------------------------------------------
  // Bootstrap: hardware + sesion + revalidacion contra server
  // ------------------------------------------------------------------
  useEffect(() => {
    (async () => {
      const hw = await window.toniclife.hardware.get();
      setHardware(hw);

      const stored = await window.toniclife.session.load();
      console.log(
        '[POS] Sesion local:',
        stored
          ? {
              licenseKey: stored.license.licenseKey,
              branch: stored.branch.code,
              expiresAt: new Date(stored.expiresAt).toISOString(),
              hasToken: !!stored.deviceToken,
            }
          : 'ninguna',
      );

      if (!stored || stored.expiresAt <= Date.now()) {
        if (stored) {
          console.warn('[POS] La sesion local expiro (timestamp local).');
          await window.toniclife.session.clear();
        }
        // Sin terminal activa no hay modo staff que restaurar: el relevo se borra.
        void window.toniclife.staffHandoff.clear().catch(() => undefined);
        setState({ kind: 'activation' });
        return;
      }

      // Hay sesion local — colocar token y validar contra server.
      setDeviceToken(stored.deviceToken);
      // Estado de liberación conocido (evita parpadeo mientras validamos).
      if (stored.operations) {
        setPosOps({
          enabled: stored.operations.enabled,
          message: stored.operations.message ?? null,
          invoicingEnabled: stored.operations.invoicingEnabled ?? true,
          attendanceEnabled: stored.operations.attendanceEnabled ?? false,
          faceRecognitionEnabled: stored.operations.faceRecognitionEnabled ?? false,
        });
      }
      const result = await validateLicense();
      console.log('[POS] Resultado de validateLicense:', result.kind);

      if (result.kind === 'ok') {
        // Refrescar datos locales con lo que devolvio el server (nombre de
        // sucursal pudo haber cambiado, status sigue active, etc.).
        const updated: StoredSession = {
          ...stored,
          license: {
            ...stored.license,
            label: result.data.label,
            status: result.data.status,
            activatedAt: result.data.activatedAt,
          },
          branch: {
            id: result.data.branch.id,
            code: result.data.branch.code,
            name: result.data.branch.name,
            timezone: result.data.branch.timezone,
            currencyCode: result.data.branch.currencyCode,
            ticketName: result.data.branch.ticketName,
            ticketHeader: result.data.branch.ticketHeader,
            ticketFooter: result.data.branch.ticketFooter,
            legacyKey: result.data.branch.legacyKey,
            country: result.data.branch.country,
          },
          operations: {
            enabled: result.data.operationsEnabled,
            message: result.data.operationsMessage,
            invoicingEnabled: result.data.invoicingEnabled ?? true,
            attendanceEnabled: result.data.attendanceEnabled ?? false,
            faceRecognitionEnabled: result.data.faceRecognitionEnabled ?? false,
          },
        };
        await window.toniclife.session.save(updated);
        setPosOps({
          enabled: result.data.operationsEnabled,
          message: result.data.operationsMessage ?? null,
          invoicingEnabled: result.data.invoicingEnabled ?? true,
          attendanceEnabled: result.data.attendanceEnabled ?? false,
          faceRecognitionEnabled: result.data.faceRecognitionEnabled ?? false,
        });
        // Estado de bloqueo inicial (el socket lo confirmará/actualizará al conectar).
        setLock({
          locked: result.data.branch.posInventoryLocked ?? false,
          message: result.data.branch.lockMessage ?? null,
        });
        setState({ kind: 'pos', session: updated });
        setWindowTitle(
          `Tonic Life POS · Sucursal ${updated.branch.code} — ${updated.branch.name}`,
        );
        restoreStaffAfterUpdate(updated.license.id);
      } else if (result.kind === 'invalid') {
        // 401: el interceptor ya limpio la sesion y mostro el toast.
        // 403: limpiamos aqui (la API rechazo por revoke/hardware mismatch).
        staffLogout();
        setDeviceToken(null);
        await window.toniclife.session.clear();
        setState({ kind: 'activation' });
      } else {
        // network-error: mantener la sesion local — el heartbeat reintentara.
        toast.warning(`Sin conexion con el servidor: ${result.message}`);
        setState({ kind: 'pos', session: stored });
        setWindowTitle(
          `Tonic Life POS · Sucursal ${stored.branch.code} — ${stored.branch.name}`,
        );
        restoreStaffAfterUpdate(stored.license.id);
      }
    })().catch((err) => {
      console.error('Error al inicializar la terminal:', err);
      setState({ kind: 'activation' });
    });
  }, []);

  // ------------------------------------------------------------------
  // Auto-update: cuando el main avisa que hay versión descargada, se
  // muestra un overlay BLOQUEANTE de pantalla completa (política de
  // operación: la terminal no sigue trabajando con versión vieja). La
  // única salida es "Reiniciar y actualizar"; el carrito persiste.
  // ------------------------------------------------------------------
  const [updateReady, setUpdateReady] = useState<string | null>(null);
  // Versión mínima forzada por el server (dictamen 2.3.3): si esta terminal
  // está por debajo de pos.min_app_version, el heartbeat lo avisa. El hard
  // block aplica cuando la actualización ya está DESCARGADA; mientras tanto
  // se avisa al cajero (sin update descargado no hay nada que instalar).
  const [updateForced, setUpdateForced] = useState<string | null>(null);
  useEffect(() => {
    const unsubscribe = window.toniclife.updater.onUpdateDownloaded(
      ({ version }) => setUpdateReady(version),
    );
    return unsubscribe;
  }, []);

  // Dictamen 2.3.2: el overlay bloqueante NO debe caer a media venta (el
  // carrito no persiste entre reinicios — decisión deliberada del store).
  // Con carrito activo se difiere: toast avisando, y el overlay entra en
  // cuanto el carrito queda vacío (venta cobrada o cancelada).
  const cartItemsCount = usePosCartStore((s) => s.cart.items.length);
  const updateDeferredToastShown = useRef(false);
  const updateOverlayVisible =
    (!!updateReady && cartItemsCount === 0) ||
    (!!updateReady && !!updateForced);
  useEffect(() => {
    if (updateReady && cartItemsCount > 0 && !updateOverlayVisible) {
      if (!updateDeferredToastShown.current) {
        updateDeferredToastShown.current = true;
        toast.info(`Actualización v${updateReady} lista`, {
          description:
            'Se aplicará al terminar la venta en curso (la venta actual no se pierde).',
          duration: 10000,
        });
      }
    }
  }, [updateReady, cartItemsCount, updateOverlayVisible]);
  useEffect(() => {
    if (updateForced && !updateReady) {
      toast.warning(
        `Esta versión (v${APP_VERSION}) está por debajo del mínimo requerido${updateForced ? ` (v${updateForced})` : ''}`,
        {
          description:
            'La actualización se está descargando; la terminal pedirá reiniciar en cuanto esté lista.',
          duration: 15000,
        },
      );
    }
  }, [updateForced, updateReady]);

  // ------------------------------------------------------------------
  // Interceptor de 401 → limpia sesion y vuelve a activacion
  // ------------------------------------------------------------------
  useEffect(() => {
    onApiUnauthorized(async (reason) => {
      console.warn('[POS] Sesion invalidada por la API:', reason);
      staffLogout(); // la sesion staff en memoria muere con la terminal
      setDeviceToken(null);
      await window.toniclife.session.clear();
      toast.error(`Sesion invalidada por el servidor: ${reason}`, {
        duration: 6000,
      });
      setState({ kind: 'activation' });
    });
  }, []);

  // ------------------------------------------------------------------
  // Heartbeat periodico mientras estemos en 'pos'
  // ------------------------------------------------------------------
  useEffect(() => {
    if (state.kind !== 'pos') {
      if (heartbeatRef.current) {
        clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
      }
      return;
    }

    heartbeatRef.current = setInterval(async () => {
      const r = await sendHeartbeat();
      if (r.kind === 'invalid') {
        // Licencia revocada o hardware mismatch: cerrar sesion (incluida la
        // sesion staff en memoria — no debe sobrevivir a la reactivacion).
        staffLogout();
        setDeviceToken(null);
        await window.toniclife.session.clear();
        toast.error('La licencia fue revocada. Vuelve a activar la terminal.');
        setState({ kind: 'activation' });
        return;
      }
      if (r.kind === 'ok') {
        // Re-aplicar el interruptor global de operación (liberar/bloquear sin
        // reiniciar). Persistir (merge sobre la sesión más reciente) para
        // recordar el estado en un arranque offline.
        setPosOps({
          enabled: r.data.operationsEnabled,
          message: r.data.operationsMessage ?? null,
          invoicingEnabled: r.data.invoicingEnabled ?? true,
          attendanceEnabled: r.data.attendanceEnabled ?? false,
          faceRecognitionEnabled: r.data.faceRecognitionEnabled ?? false,
        });
        // Dictamen 2.1.5: el heartbeat es el RESPALDO del socket para el
        // bloqueo por conteo — con el socket caído, el lock igual se aplica
        // en ≤60s (el server además rechaza ventas con 409, cinturón doble).
        if (r.data.posInventoryLocked !== undefined) {
          setLock({
            locked: !!r.data.posInventoryLocked,
            message: r.data.lockMessage ?? null,
          });
        }
        // Pausa de inventario (2.6.0): el latido respalda al socket. Un
        // servidor que no la conoce no manda el campo y no se toca nada.
        if (r.data.inventoryPause !== undefined) {
          applyInventoryPause(r.data.inventoryPause);
        }
        // Dictamen 2.3.3: versión mínima forzada desde el server.
        if (r.data.updateRequired) {
          setUpdateForced(r.data.minAppVersion ?? null);
        }
        const latest = await window.toniclife.session.load();
        if (latest) {
          await window.toniclife.session
            .save({
              ...latest,
              operations: {
                enabled: r.data.operationsEnabled,
                message: r.data.operationsMessage,
                invoicingEnabled: r.data.invoicingEnabled ?? true,
                attendanceEnabled: r.data.attendanceEnabled ?? false,
                faceRecognitionEnabled: r.data.faceRecognitionEnabled ?? false,
              },
            })
            .catch(() => {});
        }
      }
      // network-error: ignorar; el siguiente tick reintentara.
    }, HEARTBEAT_INTERVAL_MS);

    return () => {
      if (heartbeatRef.current) {
        clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
      }
    };
  }, [state.kind]);

  // 2.5.3: la caja avisa al servidor cuántas cámaras ve su equipo (Sistemas
  // lo usa para saber dónde falta cámara para el Checador). No afecta la venta.
  useCameraReport(state.kind === 'pos');
  // Hardware, periféricos y rendimiento del equipo (Sistemas › Equipos del POS).
  useSystemReport(state.kind === 'pos');

  // ------------------------------------------------------------------
  // Socket /pos: bloqueo por inventario en tiempo real (solo en 'pos')
  // ------------------------------------------------------------------
  const sessionToken = state.kind === 'pos' ? state.session.deviceToken : null;
  useEffect(() => {
    if (!sessionToken) {
      disconnectPosSocket();
      setLock({ locked: false, message: null });
      setInventoryPause(NO_INVENTORY_PAUSE);
      return;
    }
    // Avisar al cajero solo en TRANSICIONES (caída sostenida / recuperación),
    // no en cada reintento de socket.io.
    let socketDown = false;
    connectPosSocket(
      sessionToken,
      (s) => setLock(s),
      (event) => {
        // Llegó un traspaso nuevo hacia esta sucursal: refrescar el badge/lista
        // de entradas y avisar al cajero.
        void queryClient.invalidateQueries({
          queryKey: ['pos', 'incoming-transfers'],
        });
        toast.info(
          `Traspaso entrante ${event.movementNumber} de ${event.originBranchName}`,
          { description: `${event.totalItems} producto(s) por recibir` },
        );
      },
      (status, detail) => {
        if (status === 'connected') {
          if (socketDown) {
            socketDown = false;
            toast.success('Conexión en tiempo real restablecida');
          }
          return;
        }
        if (!socketDown) {
          socketDown = true;
          toast.warning(
            'Sin conexión en tiempo real con el servidor',
            {
              description:
                'Bloqueos de inventario y traspasos pueden llegar con retraso. ' +
                (detail ? `Detalle: ${detail}` : 'Reintentando…'),
            },
          );
        }
      },
      applyInventoryPause,
    );
    return () => disconnectPosSocket();
  }, [sessionToken, queryClient, applyInventoryPause]);

  // ------------------------------------------------------------------
  // Refresco manual (botón "Actualizar" del header): re-valida contra el
  // server de inmediato (sin esperar el heartbeat de 60s) — re-aplica el
  // interruptor de operación y refresca catálogo/ventas. Equivale a un F5
  // pero sin recargar toda la app (conserva la sesión y el carrito).
  // ------------------------------------------------------------------
  const refreshStatus = useCallback(async (): Promise<{
    ok: boolean;
    enabled?: boolean;
    reason?: 'invalid' | 'network';
  }> => {
    const result = await validateLicense();
    if (result.kind === 'ok') {
      setPosOps({
        enabled: result.data.operationsEnabled,
        message: result.data.operationsMessage ?? null,
        invoicingEnabled: result.data.invoicingEnabled ?? true,
        attendanceEnabled: result.data.attendanceEnabled ?? false,
        faceRecognitionEnabled: result.data.faceRecognitionEnabled ?? false,
      });
      const latest = await window.toniclife.session.load();
      if (latest) {
        await window.toniclife.session
          .save({
            ...latest,
            operations: {
              enabled: result.data.operationsEnabled,
              message: result.data.operationsMessage,
              invoicingEnabled: result.data.invoicingEnabled ?? true,
              attendanceEnabled: result.data.attendanceEnabled ?? false,
              faceRecognitionEnabled: result.data.faceRecognitionEnabled ?? false,
            },
          })
          .catch(() => {});
      }
      // Refrescar datos de negocio (catálogo, ventas recientes, etc.).
      await queryClient.invalidateQueries();
      return { ok: true, enabled: result.data.operationsEnabled };
    }
    if (result.kind === 'invalid') {
      staffLogout();
      setDeviceToken(null);
      await window.toniclife.session.clear();
      setState({ kind: 'activation' });
      return { ok: false, reason: 'invalid' };
    }
    return { ok: false, reason: 'network' };
  }, [queryClient]);

  // ------------------------------------------------------------------
  // Titulo de la ventana
  // ------------------------------------------------------------------
  useEffect(() => {
    window.toniclife.window.setTitle(windowTitle).catch(() => {});
  }, [windowTitle]);

  // ------------------------------------------------------------------
  // Handlers
  // ------------------------------------------------------------------
  async function handleActivated(response: ActivationResponse) {
    const session: StoredSession = {
      deviceToken: response.deviceToken,
      expiresAt: Date.now() + response.expiresIn * 1000,
      license: response.license,
      branch: response.branch,
    };
    await window.toniclife.session.save(session);
    setDeviceToken(session.deviceToken);
    setState({ kind: 'pos', session });
    setWindowTitle(
      `Tonic Life POS · Sucursal ${session.branch.code} — ${session.branch.name}`,
    );
  }

  function handleConflict(conflict: LicenseConflictPayload) {
    setState({ kind: 'conflict', conflict });
  }

  function handleBackToActivation() {
    setState({ kind: 'activation' });
  }

  async function handleLogout() {
    // Pedir al server que libere la licencia (auto-deactivate). Si falla
    // por red, igual limpiamos local — el admin puede liberarla manualmente.
    const r = await selfDeactivate();
    if (!r.ok) {
      toast.warning(
        'No se pudo notificar al servidor. La licencia quedara activa hasta que un admin la libere.',
      );
    } else {
      toast.success('Terminal desactivada. La licencia quedo libre para otro equipo.');
    }
    setDeviceToken(null);
    await window.toniclife.session.clear();
    setState({ kind: 'activation' });
    setWindowTitle('Tonic Life POS · Activacion de Terminal');
  }

  return (
    <div className="h-full w-full flex flex-col">
      <div className="flex-1 overflow-hidden">
        {state.kind === 'loading' && (
          <div className="h-full w-full flex flex-col items-center justify-center gap-6 bg-primary text-primary-foreground">
            <LogoMark size={120} variant="blue-outline" />
            <div className="text-center">
              <div className="text-2xl font-bold">Tonic Life POS</div>
              <div className="mt-2 text-sm text-white/75 flex items-center justify-center gap-2">
                <span className="inline-block size-2 rounded-full bg-white/80 animate-pulse" />
                Inicializando terminal...
              </div>
            </div>
          </div>
        )}
        {state.kind === 'activation' && (
          <ActivationScreen
            hardware={hardware}
            onActivated={handleActivated}
            onConflict={handleConflict}
          />
        )}
        {state.kind === 'conflict' && (
          <LicenseConflictScreen
            conflict={state.conflict}
            currentHardware={hardware}
            onBack={handleBackToActivation}
          />
        )}
        {state.kind === 'pos' && (
          <PosScreen
            session={state.session}
            onLogout={handleLogout}
            operationsEnabled={posOps.enabled}
            operationsMessage={posOps.message}
            invoicingEnabled={posOps.invoicingEnabled}
            attendanceEnabled={posOps.attendanceEnabled}
            faceRecognitionEnabled={posOps.faceRecognitionEnabled}
            inventoryPause={inventoryPause}
            onRefresh={refreshStatus}
          />
        )}
      </div>
      {/* Contorno naranja: auditoría de inventario en curso (se sigue vendiendo). */}
      <InventoryPauseOutline active={state.kind === 'pos' && inventoryPause.active} />
      {state.kind === 'pos' && lock.locked && (
        <div className="fixed inset-0 z-50">
          <InventoryLockScreen
            message={lock.message}
            branchName={state.session.branch.name}
          />
        </div>
      )}
      {/* Actualización lista: overlay bloqueante por ENCIMA de todo.
          Diferido mientras haya venta en curso (dictamen 2.3.2), salvo que el
          server fuerce versión mínima (2.3.3). */}
      {updateReady && updateOverlayVisible && (
        <div className="fixed inset-0 z-[100]">
          <UpdateRequiredScreen
            version={updateReady}
            onBeforeInstall={() =>
              staffSaveHandoffForUpdate(
                state.kind === 'pos' ? state.session.license.id : null,
              )
            }
          />
        </div>
      )}
      <Toaster />
    </div>
  );
}
