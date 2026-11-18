// ShipmentPickerDialog — "Agregar a un envío abierto". Cuando un distribuidor
// pide por varios (o llama otro a decir "mándalo con el pedido de fulano"), la
// agente NO vuelve a capturar el domicilio: busca el envío que ya está abierto
// (lo abrió ella u otra agente, en esta caja o en otra) y le suma la venta.
// Lista los envíos en captura y los terminados hace poco que Almacén todavía no
// surte (GET /pos/shipments, API mig 211). Elegir uno no crea ni cambia nada en
// el servidor: solo lo deja activo en el carrito; la venta se liga al cobrar, y
// el envío sigue siendo de quien lo abrió.

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, PackagePlus, RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { getApiErrorMessage } from '@/lib/apiError';
import { formatDateTime } from '@/lib/date';
import { posApi } from '@/lib/posApi';
import {
  isShipmentsNotInstalled,
  shipmentCountsText,
  shipmentStateText,
  unitsText,
} from '@/lib/shipments';
import type { PosShipment } from '@/types/deliveries';

interface ShipmentPickerDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Sucursal que surte (la del modo staff). */
  branchId: string;
  branchName: string;
  branchTz?: string;
  onPick: (shipment: PosShipment) => void;
}

export function ShipmentPickerDialog({
  isOpen,
  onClose,
  branchId,
  branchName,
  branchTz,
  onPick,
}: ShipmentPickerDialogProps) {
  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="z-[70] flex max-h-[88vh] flex-col overflow-hidden sm:max-w-2xl"
        overlayClassName="z-[70]"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PackagePlus className="size-5" />
            Agregar a un envío abierto
          </DialogTitle>
          <DialogDescription>
            Elige el envío al que se suma esta venta. Va al mismo domicilio y Almacén lo surte
            como un solo paquete; cada distribuidor conserva su venta, sus puntos y su ticket.
          </DialogDescription>
        </DialogHeader>
        {/* El cuerpo se monta al abrir: cada vez arranca con el buscador vacío. */}
        {isOpen && (
          <PickerBody
            branchId={branchId}
            branchName={branchName}
            branchTz={branchTz}
            onPick={onPick}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PickerBody({
  branchId,
  branchName,
  branchTz,
  onPick,
}: Pick<ShipmentPickerDialogProps, 'branchId' | 'branchName' | 'branchTz' | 'onPick'>) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  // La búsqueda viaja al servidor cuando se deja de escribir.
  useEffect(() => {
    const t = window.setTimeout(() => setSearch(text.trim()), 300);
    return () => window.clearTimeout(t);
  }, [text]);

  const query = useQuery({
    queryKey: ['pos-shipments', branchId, search],
    queryFn: () => posApi.getShipments({ branchId, search }),
    refetchInterval: 30_000,
    retry: false,
  });
  const shipments = query.data ?? [];

  return (
    <>
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            className="pl-8"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Folio del envío, quién recibe, teléfono, ciudad, folio de venta o número de distribuidor"
            maxLength={100}
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-9 gap-1 text-xs"
          onClick={() => query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw className={`size-3.5 ${query.isFetching ? 'animate-spin' : ''}`} />
          Actualizar
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {query.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Buscando envíos…
          </div>
        ) : query.isError ? (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            {isShipmentsNotInstalled(query.error)
              ? 'El servidor todavía no tiene los envíos con folio. Avisa a Sistemas; mientras tanto captura la entrega como siempre.'
              : getApiErrorMessage(query.error, 'No se pudieron cargar los envíos.')}
          </p>
        ) : shipments.length === 0 ? (
          <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
            {search
              ? `Ningún envío abierto coincide con "${search}".`
              : `No hay envíos abiertos en ${branchName}.`}{' '}
            Para abrir uno nuevo, asigna al distribuidor y confirma el domicilio de entrega.
          </p>
        ) : (
          shipments.map((s) => (
            <ShipmentCard key={s.id} shipment={s} branchTz={branchTz} onPick={() => onPick(s)} />
          ))
        )}
      </div>
    </>
  );
}

function ShipmentCard({
  shipment,
  branchTz,
  onPick,
}: {
  shipment: PosShipment;
  branchTz?: string;
  onPick: () => void;
}) {
  const live = shipment.sales.filter(
    (x) => x.deliveryStatus !== 'cancelled' && x.saleStatus !== 'cancelled',
  );
  const open = shipment.status === 'open';
  return (
    <div className="rounded-lg border p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-violet-600 px-2 py-0.5 font-mono text-[11px] font-semibold text-white">
          {shipment.folio}
        </span>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
            open ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'
          }`}
        >
          {shipmentStateText(shipment)}
        </span>
        {shipment.noTicket && (
          <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
            Sin ticket y sin nota
          </span>
        )}
        <span className="ml-auto text-muted-foreground">
          {shipmentCountsText(shipment.salesCount, shipment.unitsTotal)}
        </span>
      </div>
      <p className="mt-1.5 text-sm">
        <span className="font-medium">Recibe {shipment.recipientName}</span>
        <span className="text-muted-foreground">
          {shipment.recipientPhone ? ` · ${shipment.recipientPhone}` : ''}
        </span>
      </p>
      <p className="text-muted-foreground">{shipment.addressText}</p>
      {shipment.notes && <p className="mt-0.5 text-muted-foreground">Nota: {shipment.notes}</p>}
      {live.length > 0 ? (
        <ul className="mt-1.5 space-y-0.5">
          {live.map((x) => (
            <li key={x.deliveryId} className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-semibold">{x.saleNumber}</span>
              <span>
                {x.customerNumber ? `#${x.customerNumber} ` : ''}
                {x.customerName ?? ''}
              </span>
              <span className="text-muted-foreground">· {unitsText(x.units)}</span>
              {x.saleStatus !== 'completed' && (
                <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-700">
                  sin cobrar
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-muted-foreground">Todavía sin ventas.</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-[11px] text-muted-foreground">
          Lo abrió {shipment.openedByName} · {formatDateTime(shipment.openedAt, branchTz)}
          {!open && ' · ya está terminado: Almacén recibirá el aviso de que se le agregó una venta'}
        </p>
        <Button
          type="button"
          size="sm"
          className="h-7 gap-1 bg-violet-600 text-xs hover:bg-violet-700"
          onClick={onPick}
        >
          <PackagePlus className="size-3.5" />
          Agregar la venta a este envío
        </Button>
      </div>
    </div>
  );
}
