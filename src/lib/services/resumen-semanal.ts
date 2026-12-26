import { addDays, format, startOfWeek } from "date-fns";
import { es } from "date-fns/locale";
import { prisma } from "@/lib/prisma";
import type { Payload } from "@/lib/push";
import { formatMoneda } from "@/lib/utils";

/** Totales de una semana calendario (lunes a domingo, igual que en Inicio). */
export type TotalesSemana = { entregado: number; cobrado: number };

/** "$1,200.00 más (24%) que la anterior". */
export function compararMontos(actual: number, anterior: number): string {
  const diferencia = Math.round((actual - anterior) * 100) / 100;
  if (diferencia === 0) return "igual que la anterior";
  // Sin base no hay porcentaje: dividir entre cero daría "Infinity%".
  if (anterior === 0) return "la anterior fue de $0.00";
  const pct = Math.round((Math.abs(diferencia) / anterior) * 100);
  return `${formatMoneda(Math.abs(diferencia))} ${diferencia > 0 ? "más" : "menos"} (${pct}%) que la anterior`;
}

/** Texto del aviso, o null si no hubo movimiento en ninguna de las dos semanas. */
export function redactarResumen(
  lunes: Date,
  semana: TotalesSemana,
  anterior: TotalesSemana
): Payload | null {
  const total = semana.entregado + semana.cobrado + anterior.entregado + anterior.cobrado;
  if (total === 0) return null;
  const rango = `${format(lunes, "d MMM", { locale: es })} – ${format(addDays(lunes, 6), "d MMM", { locale: es })}`;
  return {
    title: `Tu semana (${rango})`,
    body:
      `Entregaste ${formatMoneda(semana.entregado)}: ${compararMontos(semana.entregado, anterior.entregado)}. ` +
      `Cobraste ${formatMoneda(semana.cobrado)}: ${compararMontos(semana.cobrado, anterior.cobrado)}.`,
    url: "/estado-resultados",
  };
}

async function totales(ownerId: string, desde: Date): Promise<TotalesSemana> {
  const rango = { gte: desde, lt: addDays(desde, 7) };
  const [entregado, cobrado] = await Promise.all([
    // `creadoEn` y no `fechaInicio`: esta última es el PRIMER PAGO, que en una
    // contrata semanal cae la semana siguiente a la entrega.
    prisma.contrata.aggregate({ where: { ownerId, creadoEn: rango }, _sum: { monto: true } }),
    prisma.pago.aggregate({
      where: { contrata: { ownerId }, fechaPago: rango },
      _sum: { montoAbonado: true },
    }),
  ]);
  return { entregado: entregado._sum.monto ?? 0, cobrado: cobrado._sum.montoAbonado ?? 0 };
}

/** Lunes de la última semana ya terminada. */
export function lunesSemanaPasada(hoy: Date): Date {
  return addDays(startOfWeek(hoy, { weekStartsOn: 1 }), -7);
}

export async function resumenSemanal(ownerId: string, hoy: Date = new Date()): Promise<Payload | null> {
  const lunes = lunesSemanaPasada(hoy);
  const [semana, anterior] = await Promise.all([
    totales(ownerId, lunes),
    totales(ownerId, addDays(lunes, -7)),
  ]);
  return redactarResumen(lunes, semana, anterior);
}
