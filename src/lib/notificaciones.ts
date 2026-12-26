import { differenceInCalendarDays, format } from "date-fns";
import { es } from "date-fns/locale";

function tituloDia(fecha: Date, hoy: Date): string {
  const dias = differenceInCalendarDays(hoy, fecha);
  if (dias <= 0) return "Hoy";
  if (dias === 1) return "Ayer";
  const texto = format(fecha, "EEEE d 'de' MMMM", { locale: es });
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** Agrupa por día local, conservando el orden en que vienen (más recientes primero). */
export function agruparPorDia<T extends { creadaEn: string }>(
  avisos: T[],
  hoy: Date = new Date()
): { titulo: string; avisos: T[] }[] {
  const grupos = new Map<string, T[]>();
  for (const a of avisos) {
    const titulo = tituloDia(new Date(a.creadaEn), hoy);
    grupos.set(titulo, [...(grupos.get(titulo) ?? []), a]);
  }
  return Array.from(grupos, ([titulo, lista]) => ({ titulo, avisos: lista }));
}
