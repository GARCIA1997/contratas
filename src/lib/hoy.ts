import { format } from "date-fns";

/**
 * Hoy (yyyy-MM-dd) según el teléfono. No usar `toISOString()` para esto: da
 * el día en UTC, que en México ya es mañana después de las 6 p. m.
 *
 * Va aparte de fechas.ts porque ese archivo también lo usa el worker de
 * WhatsApp: cambiarlo lo reinicia y reconecta todos los números.
 */
export function hoyISO(hoy: Date = new Date()): string {
  return format(hoy, "yyyy-MM-dd");
}

/**
 * Pasa un día suelto (yyyy-MM-dd) a mediodía UTC. A medianoche UTC en México
 * todavía es el día anterior, y los mensajes de WhatsApp que formatean en hora
 * local salían con un día menos; a mediodía el día es el mismo en ambas zonas.
 * Una fecha que ya trae hora se deja igual.
 */
export function aMediodiaUTC(fecha: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? `${fecha}T12:00:00.000Z` : fecha;
}
