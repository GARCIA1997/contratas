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
