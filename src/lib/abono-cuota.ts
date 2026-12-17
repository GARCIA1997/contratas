/**
 * Abono a una cuota desde el detalle de la contrata ("Abonar" o "Pagar").
 *
 * Puro a propósito: el servidor (`abonarPago`) y el espejo sin señal
 * (`offline/effects.ts`) llaman a esta misma función, así que el teléfono
 * muestra exactamente lo que guardará el servidor.
 *
 * Reglas:
 *  - Una cuota ya pagada no recibe más abonos: casi siempre es un segundo
 *    toque (o la pantalla mostraba datos viejos). Antes se sumaba y la cuota
 *    quedaba con el doble — inflaba lo cobrado.
 *  - Si el monto es mayor a lo que le falta a la cuota, el sobrante pasa a
 *    las siguientes cuotas pendientes de la MISMA contrata, en orden. Antes
 *    se quedaba todo en esa cuota (p. ej. $400 en cuotas de $390).
 *  - Si sobra después de cubrir toda la contrata, no se aplica: se avisa.
 */

export type PagoCuota = { id: string; numeroCuota: number; pagado: boolean; montoAbonado: number };

export type AplicacionAbonoCuota = {
  pagoId: string;
  numeroCuota: number;
  montoAplicado: number;
  quedaPagada: boolean;
  /** Cómo estaba la cuota al leerla: el servidor solo escribe si sigue igual. */
  previo: { montoAbonado: number; pagado: boolean };
};

export type RechazoAbonoCuota = { ok: false; motivo: "cuota_pagada" | "sin_cuota" | "sobrante"; sobrante?: number };
export type ResultadoAbonoCuota = { ok: true; aplicaciones: AplicacionAbonoCuota[] } | RechazoAbonoCuota;

const r = (n: number) => Math.round(n * 100) / 100;
const EPSILON = 0.01;

export function repartirAbonoCuota(
  pagos: PagoCuota[],
  abono: number,
  numeroCuota: number,
  monto: number
): ResultadoAbonoCuota {
  const inicial = pagos.find((p) => p.numeroCuota === numeroCuota);
  if (!inicial) return { ok: false, motivo: "sin_cuota" };
  if (inicial.pagado || r(abono - inicial.montoAbonado) <= EPSILON) return { ok: false, motivo: "cuota_pagada" };

  // La cuota tocada primero; después las pendientes que le siguen.
  const fila = [
    inicial,
    ...pagos
      .filter((p) => p.numeroCuota > numeroCuota && !p.pagado && r(abono - p.montoAbonado) > EPSILON)
      .sort((a, b) => a.numeroCuota - b.numeroCuota),
  ];

  const aplicaciones: AplicacionAbonoCuota[] = [];
  let restante = r(monto);
  for (const p of fila) {
    if (restante <= 0) break;
    const falta = r(abono - p.montoAbonado);
    const aplicado = Math.min(restante, falta);
    restante = r(restante - aplicado);
    aplicaciones.push({
      pagoId: p.id,
      numeroCuota: p.numeroCuota,
      montoAplicado: aplicado,
      quedaPagada: r(p.montoAbonado + aplicado) >= abono - EPSILON,
      previo: { montoAbonado: p.montoAbonado, pagado: p.pagado },
    });
  }
  if (restante > EPSILON) return { ok: false, motivo: "sobrante", sobrante: restante };
  return { ok: true, aplicaciones };
}

export function mensajeRechazoAbono(res: RechazoAbonoCuota, numeroCuota: number): string {
  if (res.motivo === "cuota_pagada") return `La cuota ${numeroCuota} ya estaba pagada: no se registró otra vez.`;
  if (res.motivo === "sin_cuota") return "Cuota no encontrada";
  return `El abono es mayor a todo lo que falta de la contrata (sobran $${res.sobrante}).`;
}
