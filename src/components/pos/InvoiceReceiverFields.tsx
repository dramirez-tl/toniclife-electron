// InvoiceReceiverFields - A nombre de quién sale la factura + sus datos fiscales.
//
// Lo usan el cobro, el reintento de timbrado y "Facturar" desde las ventas, para que los tres
// ofrezcan lo mismo: a nombre del cliente (su ficha) o a otro nombre (solo esta factura).

import { AlertTriangle } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  activeForm,
  moveToOtherName,
  patchActiveForm,
  replacesSavedRfc,
  type InvoiceForm,
  type InvoiceTarget,
} from '@/lib/invoiceReceiver';
import type { SatCatalogItem } from '@/types/pos';
import { FiscalDataFields } from './FiscalDataFields';

const TARGETS: Array<{ value: InvoiceTarget; label: string; hint: string }> = [
  {
    value: 'customer',
    label: 'A nombre del cliente',
    hint: 'Se usan sus datos fiscales guardados. Lo que corrijas aquí queda guardado en su ficha.',
  },
  {
    value: 'other',
    label: 'A otro nombre',
    hint: 'Para otra razón social u otra persona. Estos datos son solo para esta factura: los datos fiscales guardados del cliente no cambian.',
  },
];

interface InvoiceReceiverFieldsProps {
  form: InvoiceForm;
  onChange: (update: (form: InvoiceForm) => InvoiceForm) => void;
  catalogs?: { regimes: SatCatalogItem[]; cfdiUses: SatCatalogItem[] };
  paymentMethod: 'PUE' | 'PPD';
  onPaymentMethodChange: (pm: 'PUE' | 'PPD') => void;
  /** true = la venta tiene un cobro "Por definir": PUE deshabilitado. */
  ppdRequired?: boolean;
  disabled?: boolean;
}

export function InvoiceReceiverFields({
  form,
  onChange,
  catalogs,
  paymentMethod,
  onPaymentMethodChange,
  ppdRequired,
  disabled = false,
}: InvoiceReceiverFieldsProps) {
  const selected = TARGETS.find((t) => t.value === form.target) ?? TARGETS[0];

  return (
    <div className="space-y-3">
      <div>
        <p
          id="invoice-target-label"
          className="mb-1 text-xs font-medium text-muted-foreground"
        >
          ¿A nombre de quién?
        </p>
        <div
          className="grid grid-cols-2 gap-2"
          role="group"
          aria-labelledby="invoice-target-label"
        >
          {TARGETS.map((t) => (
            <Button
              key={t.value}
              type="button"
              variant="outline"
              onClick={() => onChange((f) => ({ ...f, target: t.value }))}
              disabled={disabled}
              aria-pressed={form.target === t.value}
              className={cn(
                form.target === t.value &&
                  'border-primary bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary',
              )}
            >
              {t.label}
            </Button>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">{selected.hint}</p>
      </div>

      {replacesSavedRfc(form) && (
        <Alert>
          <AlertTriangle />
          <AlertDescription>
            <p>
              Cambiaste el RFC guardado del cliente ({form.saved?.rfc}). Si la
              factura es para otra razón social u otra persona, pásala a «A otro
              nombre» para que el cliente no pierda sus datos.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => onChange(moveToOtherName)}
              disabled={disabled}
            >
              Pasar a otro nombre
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <FiscalDataFields
        value={activeForm(form)}
        onChange={(patch) => onChange((f) => patchActiveForm(f, patch))}
        catalogs={catalogs}
        paymentMethod={paymentMethod}
        onPaymentMethodChange={onPaymentMethodChange}
        ppdRequired={ppdRequired}
        disabled={disabled}
      />
    </div>
  );
}
