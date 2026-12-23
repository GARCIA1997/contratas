import type { TipoContrata } from "@prisma/client";

/** Qué contratas de un cliente pasan a Deudores y cuánto suman. */

type ContrataConSaldo = { estado: string; saldo: number };

export type ContrataDePase = ContrataConSaldo & {
  id: string;
  tipo: TipoContrata;
  monto: number;
  pagados: number;
  total: number;
};

/** Solo activas con saldo: las liquidadas y las que ya están en deuda no se tocan. */
export function resumenPaseADeudor<T extends ContrataConSaldo>(contratas: T[]): { contratas: T[]; total: number } {
  const activas = contratas.filter((c) => c.estado !== "LIQUIDADA" && c.estado !== "EN_DEUDA" && c.saldo > 0);
  return { contratas: activas, total: Math.round(activas.reduce((s, c) => s + c.saldo, 0) * 100) / 100 };
}
