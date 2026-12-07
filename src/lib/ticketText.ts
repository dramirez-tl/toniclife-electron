// ticketText.ts - Encabezado y pie del ticket que configura cada sucursal
// (admin › Sucursales › Configuración de ticket: «Encabezado del Ticket» y
// «Pie del Ticket»). Lógica PURA, cubierta por vitest.
//
// 7-dic-2026 (Sistemas, urgente): el pie capturado en la sucursal ("EN TONIC
// LIFE... CONFIAMOS EN DIOS") no salía en el ticket porque el POS nunca lo
// leía. El servidor ya manda `ticketHeader` y `ticketFooter` con la sucursal;
// aquí se acomodan al ancho del papel.

/** Renglones máximos que ocupa cada texto en el ticket (el papel es angosto y
 *  un texto muy largo alargaría cada ticket). */
export const TICKET_HEADER_MAX_LINES = 4;
export const TICKET_FOOTER_MAX_LINES = 6;

/** Parte un renglón por palabras al ancho del papel (una palabra más larga
 *  que el ancho se corta). */
function wrapLine(text: string, width: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (current.length === 0) current = word;
    else if (current.length + 1 + word.length <= width) current += ' ' + word;
    else {
      lines.push(current);
      current = word;
    }
    while (current.length > width) {
      lines.push(current.slice(0, width));
      current = current.slice(width);
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

/**
 * Renglones a imprimir de un texto libre del ticket: respeta los saltos de
 * línea que capturó la sucursal, envuelve cada renglón por palabras al ancho
 * del papel y corta en `maxLines` (el último termina en "..." para que se
 * note). Sin texto ⇒ lista vacía (no se imprime nada, ni un renglón en blanco).
 */
export function ticketTextLines(
  text: string | null | undefined,
  cols: number,
  maxLines: number,
): string[] {
  const width = Math.max(8, Math.floor(cols));
  const out: string[] = [];
  for (const raw of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    out.push(...wrapLine(raw, width));
  }
  if (out.length <= maxLines) return out;
  const kept = out.slice(0, Math.max(1, maxLines));
  const last = kept[kept.length - 1];
  kept[kept.length - 1] =
    (last.length > width - 3 ? last.slice(0, width - 3) : last) + '...';
  return kept;
}
