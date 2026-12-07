// ticketText.test.ts - Encabezado y pie del ticket de la sucursal: cómo se
// acomodan al ancho del papel (80 mm = 48 columnas, 58 mm = 32).

import { describe, expect, it } from 'vitest';
import {
  TICKET_FOOTER_MAX_LINES,
  TICKET_HEADER_MAX_LINES,
  ticketTextLines,
} from './ticketText';

const PIE = '"EN TONIC LIFE... CONFIAMOS EN DIOS"';

describe('ticketTextLines: pie y encabezado del ticket', () => {
  it('el pie de la sucursal cabe en un renglón en papel de 80 mm', () => {
    expect(ticketTextLines(PIE, 48, TICKET_FOOTER_MAX_LINES)).toEqual([PIE]);
  });

  it('en papel de 58 mm se parte por palabras, sin cortar ninguna', () => {
    const lines = ticketTextLines(PIE, 32, TICKET_FOOTER_MAX_LINES);
    expect(lines).toEqual(['"EN TONIC LIFE... CONFIAMOS EN', 'DIOS"']);
    expect(lines.every((l) => l.length <= 32)).toBe(true);
  });

  it('sin texto no se imprime nada (ni un renglón en blanco)', () => {
    expect(ticketTextLines(undefined, 48, 6)).toEqual([]);
    expect(ticketTextLines(null, 48, 6)).toEqual([]);
    expect(ticketTextLines('', 48, 6)).toEqual([]);
    expect(ticketTextLines('   \n  \n', 48, 6)).toEqual([]);
  });

  it('respeta los renglones que capturó la sucursal', () => {
    expect(ticketTextLines('Horario: L-V 9 a 18 h\r\nSábado 9 a 14 h', 48, 6)).toEqual([
      'Horario: L-V 9 a 18 h',
      'Sábado 9 a 14 h',
    ]);
  });

  it('un texto larguísimo se corta en el tope de renglones y lo avisa con "..."', () => {
    const long = Array.from({ length: 60 }, (_, i) => `palabra${i}`).join(' ');
    const footer = ticketTextLines(long, 32, TICKET_FOOTER_MAX_LINES);
    expect(footer).toHaveLength(TICKET_FOOTER_MAX_LINES);
    expect(footer[footer.length - 1].endsWith('...')).toBe(true);
    expect(footer.every((l) => l.length <= 32)).toBe(true);
    expect(ticketTextLines(long, 48, TICKET_HEADER_MAX_LINES)).toHaveLength(TICKET_HEADER_MAX_LINES);
  });

  it('una palabra más larga que el papel se parte en vez de salirse', () => {
    const lines = ticketTextLines('A'.repeat(70), 32, 6);
    expect(lines).toEqual(['A'.repeat(32), 'A'.repeat(32), 'A'.repeat(6)]);
  });
});
