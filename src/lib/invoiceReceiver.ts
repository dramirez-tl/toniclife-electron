// invoiceReceiver.ts - A nombre de quién sale la factura (Contabilidad, 16-dic-2026).
//
// Hasta la 2.6.0 la caja guardaba en la ficha del cliente los datos con los que se facturaba cada
// compra: si el distribuidor pedía la factura para otra razón social o para alguien más, sus datos
// fiscales se perdían. Desde la 2.8.0 hay dos caminos:
//   - «A nombre del cliente»: como siempre. Lo que se corrija se guarda en su ficha.
//   - «A otro nombre»: los datos viajan solo con esa factura (`receiver`); la ficha ni se lee ni se
//     toca.
// Aquí vive la lógica (pura) que comparten el cobro, el reintento y "Facturar" desde las ventas.

import { posApi } from '@/lib/posApi';
import type {
  CreateFiscalDataInput,
  FiscalData,
  InvoiceReceiverInput,
  InvoiceRequest,
  Sale,
} from '@/types/pos';

/** Valores del formulario (sin customerId: lo pone quien guarda). */
export type FiscalFormValue = Omit<CreateFiscalDataInput, 'customerId'>;

export const EMPTY_FISCAL_FORM: FiscalFormValue = {
  rfc: '',
  legalName: '',
  fiscalRegime: '',
  postalCode: '',
  cfdiUse: 'G03',
  email: '',
};

/** Obligatorios para timbrar: RFC, razón social, régimen y CP. */
export function isFiscalFormComplete(f: FiscalFormValue): boolean {
  return !!(
    f.rfc.trim() &&
    f.legalName.trim() &&
    f.fiscalRegime &&
    f.postalCode.trim()
  );
}

/** Normaliza lo capturado antes de mandarlo al API (mayúsculas, sin
 *  espacios sobrantes). */
export function normalizeFiscalForm(f: FiscalFormValue): FiscalFormValue {
  return {
    ...f,
    rfc: f.rfc.trim().toUpperCase(),
    legalName: f.legalName.trim().toUpperCase(),
    postalCode: f.postalCode.trim(),
    cfdiUse: f.cfdiUse || undefined,
    email: f.email?.trim() || undefined,
  };
}

/** customer = con los datos del cliente; other = a otro nombre. */
export type InvoiceTarget = 'customer' | 'other';

export interface InvoiceForm {
  target: InvoiceTarget;
  /** Lo que se ve en «A nombre del cliente». */
  customer: FiscalFormValue;
  /** Lo que se ve en «A otro nombre». Cada lado conserva lo suyo al cambiar. */
  other: FiscalFormValue;
  /** Los datos que el cliente tenía guardados al abrir; null = ninguno. */
  saved: FiscalFormValue | null;
}

/** Formulario vacío; `rfc` = el que traiga la venta o el carrito. */
export function emptyInvoiceForm(rfc = ''): InvoiceForm {
  return {
    target: 'customer',
    customer: { ...EMPTY_FISCAL_FORM, rfc },
    other: { ...EMPTY_FISCAL_FORM },
    saved: null,
  };
}

/** El formulario que se está viendo (y el que se va a timbrar). */
export function activeForm(form: InvoiceForm): FiscalFormValue {
  return form[form.target];
}

/** Aplica lo tecleado al lado que se está viendo. */
export function patchActiveForm(
  form: InvoiceForm,
  patch: Partial<FiscalFormValue>,
): InvoiceForm {
  return {
    ...form,
    [form.target]: { ...form[form.target], ...patch },
  };
}

/** Pre-llena «A nombre del cliente» con su ficha. Sin ficha queda como estaba. */
export function withSavedFiscalData(
  form: InvoiceForm,
  rows: FiscalData[] | null | undefined,
): InvoiceForm {
  const fd = rows?.find((r) => r.isDefault) ?? rows?.[0];
  if (!fd) return form;
  const saved: FiscalFormValue = {
    rfc: fd.rfc ?? '',
    legalName: fd.legalName ?? '',
    fiscalRegime: fd.taxRegime ?? '',
    postalCode: fd.postalCode ?? '',
    cfdiUse: fd.defaultCfdiUse ?? 'G03',
    email: fd.email ?? '',
  };
  return { ...form, customer: saved, saved };
}

/** Abre en «A otro nombre» con lo que ya se había capturado para esa factura. */
export function withOtherReceiver(
  form: InvoiceForm,
  receiver: InvoiceReceiverInput | FiscalFormValue | null | undefined,
): InvoiceForm {
  if (!receiver) return form;
  return {
    ...form,
    target: 'other',
    other: {
      rfc: receiver.rfc,
      legalName: receiver.legalName,
      fiscalRegime: receiver.fiscalRegime,
      postalCode: receiver.postalCode,
      cfdiUse: receiver.cfdiUse || 'G03',
      email: receiver.email ?? '',
    },
  };
}

const normalizedRfc = (rfc: string) => rfc.replace(/\s/g, '').toUpperCase();

/**
 * ¿Están a punto de cambiarle el RFC guardado al cliente? Es la señal de que la factura es para
 * otra razón social u otra persona. Solo con un RFC ya completo (12 o 13): no mientras se teclea.
 */
export function replacesSavedRfc(form: InvoiceForm): boolean {
  if (form.target !== 'customer' || !form.saved?.rfc) return false;
  const typed = normalizedRfc(form.customer.rfc);
  return typed.length >= 12 && typed !== normalizedRfc(form.saved.rfc);
}

/** Pasa lo tecleado a «A otro nombre» y deja los datos del cliente como estaban. */
export function moveToOtherName(form: InvoiceForm): InvoiceForm {
  return {
    ...form,
    target: 'other',
    other: { ...form.customer },
    customer: form.saved ? { ...form.saved } : { ...EMPTY_FISCAL_FORM },
  };
}

/** Lo que se pide al cobrar o al timbrar. */
export function toInvoiceRequest(
  form: InvoiceForm,
  customerId: string,
  invoicePaymentMethod: 'PUE' | 'PPD',
): InvoiceRequest {
  return {
    fiscalData: { ...normalizeFiscalForm(activeForm(form)), customerId },
    invoicePaymentMethod,
    ...(form.target === 'other' ? { otherName: true } : {}),
  };
}

/**
 * Timbra la factura de una venta ya cobrada. A nombre del cliente guarda antes su ficha; a otro
 * nombre NO la toca: los datos van solo con la factura.
 */
export async function issueInvoice(
  saleId: string,
  request: InvoiceRequest,
): Promise<Sale> {
  if (request.otherName) {
    const { rfc, legalName, fiscalRegime, postalCode, cfdiUse, email } =
      request.fiscalData;
    return posApi.stampSale(saleId, request.invoicePaymentMethod, {
      rfc,
      legalName,
      fiscalRegime,
      postalCode,
      cfdiUse,
      email,
    });
  }
  await posApi.saveFiscalData(request.fiscalData);
  return posApi.stampSale(saleId, request.invoicePaymentMethod);
}
