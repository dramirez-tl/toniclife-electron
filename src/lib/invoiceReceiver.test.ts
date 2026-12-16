// «Facturar a otro nombre» (16-dic-2026): la factura puede salir a otra razón social o a otra
// persona sin que el cliente pierda los datos fiscales que ya tenía guardados.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  saveFiscalData: vi.fn(),
  stampSale: vi.fn(),
}));

vi.mock('@/lib/posApi', () => ({
  posApi: {
    saveFiscalData: mocks.saveFiscalData,
    stampSale: mocks.stampSale,
  },
}));

import {
  activeForm,
  emptyInvoiceForm,
  isFiscalFormComplete,
  issueInvoice,
  moveToOtherName,
  patchActiveForm,
  replacesSavedRfc,
  toInvoiceRequest,
  withOtherReceiver,
  withSavedFiscalData,
  type FiscalFormValue,
} from './invoiceReceiver';
import type { FiscalData } from '@/types/pos';

const SAVED_ROW = {
  id: 'fd-1',
  customerId: 'cust-1',
  rfc: 'LUMA800101AB1',
  legalName: 'MARTA LUNA PEREZ',
  taxRegime: '612',
  postalCode: '38000',
  defaultCfdiUse: 'G03',
  email: 'marta@ejemplo.test',
  isDefault: true,
} as unknown as FiscalData;

const OTHER: FiscalFormValue = {
  rfc: ' cej200202xy3 ',
  legalName: ' comercial ejemplo ',
  fiscalRegime: '601',
  postalCode: ' 76000 ',
  cfdiUse: 'G01',
  email: ' facturas@ejemplo.test ',
};

beforeEach(() => {
  mocks.saveFiscalData.mockReset().mockResolvedValue(undefined);
  mocks.stampSale.mockReset().mockResolvedValue({ id: 'sale-1' });
});

describe('a nombre de quién sale la factura', () => {
  it('abre a nombre del cliente, con los datos que tiene guardados', () => {
    const form = withSavedFiscalData(emptyInvoiceForm('XAXX'), [SAVED_ROW]);
    expect(form.target).toBe('customer');
    expect(activeForm(form)).toMatchObject({
      rfc: 'LUMA800101AB1',
      fiscalRegime: '612',
      email: 'marta@ejemplo.test',
    });
    expect(isFiscalFormComplete(activeForm(form))).toBe(true);
  });

  it('sin datos guardados queda el RFC de la venta para capturar lo demás', () => {
    const form = withSavedFiscalData(emptyInvoiceForm('LUMA800101AB1'), []);
    expect(activeForm(form).rfc).toBe('LUMA800101AB1');
    expect(form.saved).toBeNull();
    expect(isFiscalFormComplete(activeForm(form))).toBe(false);
  });

  it('«a otro nombre» empieza vacío y cada lado conserva lo suyo', () => {
    let form = withSavedFiscalData(emptyInvoiceForm(), [SAVED_ROW]);
    form = { ...form, target: 'other' };
    expect(activeForm(form).rfc).toBe('');
    form = patchActiveForm(form, OTHER);
    expect(activeForm({ ...form, target: 'customer' }).rfc).toBe(
      'LUMA800101AB1',
    );
    expect(activeForm(form).rfc).toBe(OTHER.rfc);
  });

  it('si llega la ficha cuando ya se captura a otro nombre, no pisa lo tecleado', () => {
    const typing = patchActiveForm(
      { ...emptyInvoiceForm(), target: 'other' },
      OTHER,
    );
    const form = withSavedFiscalData(typing, [SAVED_ROW]);
    expect(form.target).toBe('other');
    expect(activeForm(form)).toEqual(OTHER);
  });
});

describe('aviso al cambiarle el RFC guardado al cliente', () => {
  const base = withSavedFiscalData(emptyInvoiceForm(), [SAVED_ROW]);

  it('avisa con un RFC completo distinto al guardado', () => {
    expect(
      replacesSavedRfc(patchActiveForm(base, { rfc: 'CEJ200202XY3' })),
    ).toBe(true);
  });

  it('no avisa mientras se teclea, ni con el mismo RFC, ni si no tenía datos', () => {
    expect(replacesSavedRfc(patchActiveForm(base, { rfc: 'CEJ2002' }))).toBe(
      false,
    );
    expect(
      replacesSavedRfc(patchActiveForm(base, { rfc: 'luma800101ab1 ' })),
    ).toBe(false);
    expect(
      replacesSavedRfc(
        patchActiveForm(emptyInvoiceForm(), { rfc: 'CEJ200202XY3' }),
      ),
    ).toBe(false);
  });

  it('«Pasar a otro nombre» mueve lo tecleado y devuelve al cliente sus datos', () => {
    const form = moveToOtherName(
      patchActiveForm(base, { rfc: 'CEJ200202XY3', legalName: 'EJEMPLO' }),
    );
    expect(form.target).toBe('other');
    expect(form.other).toMatchObject({
      rfc: 'CEJ200202XY3',
      legalName: 'EJEMPLO',
    });
    expect(form.customer).toEqual(base.saved);
    expect(replacesSavedRfc(form)).toBe(false);
  });
});

describe('timbrar', () => {
  it('a otro nombre NO guarda nada en la ficha: los datos van con la factura', async () => {
    const form = withOtherReceiver(
      withSavedFiscalData(emptyInvoiceForm(), [SAVED_ROW]),
      OTHER,
    );
    const request = toInvoiceRequest(form, 'cust-1', 'PUE');
    expect(request.otherName).toBe(true);

    await issueInvoice('sale-1', request);

    expect(mocks.saveFiscalData).not.toHaveBeenCalled();
    expect(mocks.stampSale).toHaveBeenCalledWith('sale-1', 'PUE', {
      rfc: 'CEJ200202XY3',
      legalName: 'COMERCIAL EJEMPLO',
      fiscalRegime: '601',
      postalCode: '76000',
      cfdiUse: 'G01',
      email: 'facturas@ejemplo.test',
    });
  });

  it('a nombre del cliente sigue como siempre: guarda su ficha y timbra sin receptor', async () => {
    const form = withSavedFiscalData(emptyInvoiceForm(), [SAVED_ROW]);
    const request = toInvoiceRequest(form, 'cust-1', 'PPD');
    expect(request).not.toHaveProperty('otherName');

    await issueInvoice('sale-1', request);

    expect(mocks.saveFiscalData).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'cust-1', rfc: 'LUMA800101AB1' }),
    );
    expect(mocks.stampSale).toHaveBeenCalledWith('sale-1', 'PPD');
  });

  it('si el cajero cambia de opinión, se timbra lo que está viendo', () => {
    const form = withOtherReceiver(
      withSavedFiscalData(emptyInvoiceForm(), [SAVED_ROW]),
      OTHER,
    );
    const request = toInvoiceRequest(
      { ...form, target: 'customer' },
      'cust-1',
      'PUE',
    );
    expect(request.otherName).toBeUndefined();
    expect(request.fiscalData.rfc).toBe('LUMA800101AB1');
  });

  it('un intento «a otro nombre» sin timbrar se reabre con lo capturado', () => {
    const form = withOtherReceiver(emptyInvoiceForm('LUMA800101AB1'), {
      rfc: 'CEJ200202XY3',
      legalName: 'COMERCIAL EJEMPLO',
      fiscalRegime: '601',
      postalCode: '76000',
      cfdiUse: null,
      email: null,
    });
    expect(form.target).toBe('other');
    expect(activeForm(form)).toMatchObject({ cfdiUse: 'G03', email: '' });
    expect(isFiscalFormComplete(activeForm(form))).toBe(true);
    // Sin intento previo se queda a nombre del cliente.
    expect(withOtherReceiver(emptyInvoiceForm(), undefined).target).toBe(
      'customer',
    );
  });
});
