// ShipmentNextDialog — La pregunta que sale al cobrar una venta a domicilio:
// "¿Va otra venta en este mismo envío?". Es lo que vuelve fácil juntar los
// pedidos de varios distribuidores que viajan a un solo domicilio: no hay que
// marcar nada antes; se cobra la primera venta y la caja pregunta.
//
// Envío que abrió ESTA caja:
//   - "Sí, agregar otra venta": sigue en captura; se asigna al siguiente
//     distribuidor y se cobra su venta (sus puntos, su ticket).
//   - "No, terminar envío": Almacén recibe el envío completo en una sola orden.
// Envío al que la caja se SUMÓ (lo abrió otra agente; se eligió en el buscador):
//   - "No, es todo de mi parte" solo lo suelta del carrito: lo termina quien lo
//     abrió, o el servidor a los 30 minutos sin movimiento. Si ya está completo
//     se puede terminar ahí mismo.
// Envío que YA estaba terminado (propio o ajeno): Almacén recibió el aviso de
// la venta agregada y no hay nada que terminar; "No, es todo" lo suelta.
// Cerrar el diálogo sin elegir deja el envío en el carrito.

import { Loader2, PackageCheck, PackagePlus, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { salesText, type ShipmentAskKind } from '@/lib/shipments';

export interface ShipmentAsk {
  shipmentId: string;
  folio: string;
  recipientName: string;
  addressText: string;
  /** La venta recién cobrada. */
  saleNumber: string;
  /** Todas las ventas del envío, incluida la recién cobrada. */
  sales: string[];
  noTicket?: boolean;
  /** De esta caja y en captura, ajeno en captura, o ya terminado. */
  kind: ShipmentAskKind;
  /** Quién lo abrió (solo se dice cuando la caja se sumó a uno ajeno). */
  openedByName?: string;
}

interface ShipmentNextDialogProps {
  ask: ShipmentAsk | null;
  /** Terminando el envío en el servidor. */
  busy: boolean;
  onAddAnother: () => void;
  /** Termina el envío en el servidor: Almacén ya lo puede surtir. */
  onFinish: () => void;
  /** Suelta el envío del carrito sin tocarlo (envío ajeno). */
  onRelease: () => void;
}

export function ShipmentNextDialog({
  ask,
  busy,
  onAddAnother,
  onFinish,
  onRelease,
}: ShipmentNextDialogProps) {
  const own = ask?.kind === 'own';
  return (
    <Dialog open={!!ask} onOpenChange={(o) => !o && !busy && onAddAnother()}>
      <DialogContent className="z-[70] sm:max-w-lg" overlayClassName="z-[70]">
        {ask && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Truck className="size-5 text-violet-600" />
                ¿Va otra venta en este mismo envío?
              </DialogTitle>
              <DialogDescription>
                La venta <span className="font-mono font-semibold">{ask.saleNumber}</span> ya quedó en
                el envío <span className="font-mono font-semibold">{ask.folio}</span>
                {ask.kind === 'joined_open' && ask.openedByName
                  ? `, que abrió ${ask.openedByName}`
                  : ''}
                .
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 text-sm">
              <div className="rounded-md border border-violet-200 bg-violet-50 px-3 py-2 text-violet-900">
                <p className="font-medium">Recibe {ask.recipientName}</p>
                <p className="text-xs">{ask.addressText}</p>
                {ask.noTicket && (
                  <p className="mt-1 text-xs font-semibold text-red-700">Sin ticket y sin nota</p>
                )}
                <p className="mt-1 text-xs">
                  {salesText(ask.sales.length)} en el envío:{' '}
                  <span className="font-mono">{ask.sales.join(', ')}</span>
                </p>
              </div>
              {own ? (
                <p className="text-muted-foreground">
                  Si otro distribuidor manda su pedido a este mismo domicilio, elige{' '}
                  <span className="font-medium text-foreground">Sí</span>, asígnalo y cobra su venta:
                  cada quien conserva sus puntos y su ticket. Al terminar, Almacén recibe todo el
                  envío en una sola orden.
                </p>
              ) : ask.kind === 'closed' ? (
                <p className="text-muted-foreground">
                  Este envío ya estaba terminado: Almacén recibió el aviso de que se le agregó tu
                  venta, para volver a imprimir la orden.
                </p>
              ) : (
                <p className="text-muted-foreground">
                  El envío sigue en captura. Lo termina quien lo abrió, o se termina solo a los 30
                  minutos sin movimiento.{' '}
                  <button
                    type="button"
                    className="font-medium text-violet-700 underline underline-offset-2 hover:text-violet-900 disabled:opacity-50"
                    onClick={onFinish}
                    disabled={busy}
                  >
                    Si ya está completo, termínalo ahora
                  </button>
                  .
                </p>
              )}
            </div>

            <DialogFooter className="gap-2 sm:justify-between">
              <Button type="button" variant="outline" onClick={onAddAnother} disabled={busy}>
                <PackagePlus className="size-4" />
                Sí, agregar otra venta
              </Button>
              {own ? (
                <Button type="button" autoFocus onClick={onFinish} disabled={busy}>
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <PackageCheck className="size-4" />
                  )}
                  No, terminar envío
                </Button>
              ) : (
                <Button type="button" autoFocus onClick={onRelease} disabled={busy}>
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <PackageCheck className="size-4" />
                  )}
                  {ask.kind === 'closed' ? 'No, es todo' : 'No, es todo de mi parte'}
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
