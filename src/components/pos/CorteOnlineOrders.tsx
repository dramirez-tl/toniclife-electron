// CorteOnlineOrders - Sección "Pedidos en línea de la sucursal" del corte (17-nov-2026).
//
// Lo que se vendió y se pagó en la tienda en línea y se surte o se recoge en esta sucursal.
// Contabilidad se lo revisa a la sucursal aunque ella no recibió el dinero, así que va en el
// corte, pero SIEMPRE aparte de la caja: no se suma a "Monto total" ni a efectivo o tarjeta.
// Cada pedido dice con qué se cobró: tarjeta u OXXO, los dos por Stripe (con su referencia).
// Datos del bloque `onlineOrders` del resumen del corte; sin bloque no se pinta nada.

import { Globe } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatTime, localDateOf } from '@/lib/date';
import {
  onlineDeliveryText,
  onlinePaymentText,
  type CorteTotals,
} from '@/lib/corteOnline';
import type { OnlineOrdersBlock } from '@/types/pos';

interface Props {
  block: OnlineOrdersBlock;
  totals: CorteTotals;
  fmt: (n: number) => string;
  branchTz?: string;
  /** Con varios días se muestra la fecha de cada pedido. */
  singleDay: boolean;
}

export function CorteOnlineOrders({ block, totals, fmt, branchTz, singleDay }: Props) {
  return (
    <section
      className="rounded-lg border border-sky-200 bg-sky-50/40 p-4"
      aria-label="Pedidos en línea de la sucursal"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Globe className="h-4 w-4 text-sky-700" />
            Pedidos en línea de la sucursal ({block.count})
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Se pagaron en la tienda en línea y se surten o se recogen aquí. Ese dinero no entra a la
            caja: no está sumado en el monto total ni en efectivo o tarjeta.
          </p>
        </div>
        <div className="text-right">
          <p className="text-xs text-muted-foreground">Cobrado en línea</p>
          <p className="text-lg font-semibold tabular-nums text-sky-800">{fmt(block.total)}</p>
        </div>
      </div>

      {/* Caja + en línea = lo que Contabilidad le revisa a la sucursal */}
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Figure label="Caja (punto de venta)" value={fmt(totals.register)} />
        <Figure label={`Pedidos en línea (${totals.onlineCount})`} value={fmt(totals.online)} />
        <Figure label="Total de la sucursal" value={fmt(totals.branch)} strong />
      </div>

      {/* Con qué se cobraron */}
      <div className="mt-3 rounded-lg border bg-background divide-y">
        {block.byPayment.map((p) => (
          <div key={p.label} className="flex items-center justify-between px-3 py-2 text-sm">
            <span className="text-muted-foreground">
              {p.label}
              <span className="ml-1.5 text-xs text-muted-foreground/80">
                · {p.count} {p.count === 1 ? 'pedido' : 'pedidos'}
              </span>
            </span>
            <span className="font-medium tabular-nums text-foreground">{fmt(p.total)}</span>
          </div>
        ))}
      </div>

      <div className="mt-3 max-h-80 overflow-auto rounded-lg border bg-background">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Pedido</TableHead>
              <TableHead>{singleDay ? 'Hora' : 'Fecha y hora'}</TableHead>
              <TableHead>Cliente</TableHead>
              <TableHead>Cobro</TableHead>
              <TableHead>Entrega</TableHead>
              <TableHead className="text-right">Piezas</TableHead>
              <TableHead className="text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {block.orders.map((o) => (
              <TableRow key={o.id}>
                <TableCell className="font-mono text-xs">{o.orderNumber}</TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  {singleDay ? '' : `${localDateOf(o.orderedAt, branchTz)} `}
                  {formatTime(o.orderedAt, branchTz)}
                </TableCell>
                <TableCell className="whitespace-normal">
                  {o.customerName}
                  {o.customerNumber && (
                    <span className="ml-1 text-xs text-muted-foreground">#{o.customerNumber}</span>
                  )}
                </TableCell>
                <TableCell className="whitespace-normal text-sm" title={onlinePaymentText(o)}>
                  {o.paymentLabel}
                  {o.paymentReference && (
                    <span className="block font-mono text-xs text-muted-foreground">
                      ref. {o.paymentReference}
                    </span>
                  )}
                </TableCell>
                <TableCell className="whitespace-normal text-sm" title={onlineDeliveryText(o)}>
                  {o.deliveryLabel}
                  <span className="block text-xs text-muted-foreground">
                    {o.deliveryMode === 'pickup' ? 'Recoger en sucursal' : 'Envío a domicilio'}
                    {o.receivedByName ? ` · recibió ${o.receivedByName}` : ''}
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{o.units}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{fmt(o.total)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        También salen en el Excel (formato anterior) y en el PDF del corte. Sus productos no se suman
        a &quot;Ventas por producto&quot; ni a los Excel por ticket y por producto, que son de la caja.
      </p>
    </section>
  );
}

function Figure({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`rounded-md border px-3 py-2 ${strong ? 'border-sky-300 bg-sky-100/60' : 'bg-background'}`}>
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`tabular-nums ${strong ? 'text-base font-bold text-sky-900' : 'text-sm font-semibold text-foreground'}`}>
        {value}
      </p>
    </div>
  );
}
