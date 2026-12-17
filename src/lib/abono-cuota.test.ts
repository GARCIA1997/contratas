import { describe, expect, it } from "vitest";
import { repartirAbonoCuota, type PagoCuota } from "./abono-cuota";

const pagos = (abonados: number[], abono: number): PagoCuota[] =>
  abonados.map((m, i) => ({ id: `p${i + 1}`, numeroCuota: i + 1, montoAbonado: m, pagado: m >= abono }));

describe("abono a una cuota desde el detalle de la contrata", () => {
  it("una cuota ya pagada no recibe otro abono (segundo toque)", () => {
    expect(repartirAbonoCuota(pagos([390, 0], 390), 390, 1, 390)).toEqual({ ok: false, motivo: "cuota_pagada" });
  });

  it("abono exacto: solo esa cuota, queda pagada", () => {
    const r = repartirAbonoCuota(pagos([0, 0], 390), 390, 1, 390);
    expect(r.ok && r.aplicaciones).toEqual([
      { pagoId: "p1", numeroCuota: 1, montoAplicado: 390, quedaPagada: true, previo: { montoAbonado: 0, pagado: false } },
    ]);
  });

  it("$400 en cuota de $390: los $10 pasan a la siguiente (caso Luis Angel)", () => {
    const r = repartirAbonoCuota(pagos([390, 0, 0], 390), 390, 2, 400);
    expect(r.ok && r.aplicaciones.map((a) => [a.numeroCuota, a.montoAplicado, a.quedaPagada])).toEqual([
      [2, 390, true],
      [3, 10, false],
    ]);
  });

  it("completa una cuota parcial y salta las ya pagadas", () => {
    // Cuota 1 con $2,000 de $4,250; la 2 ya pagada; el resto va a la 3.
    const r = repartirAbonoCuota(pagos([2000, 4250, 0], 4250), 4250, 1, 4500);
    expect(r.ok && r.aplicaciones.map((a) => [a.numeroCuota, a.montoAplicado])).toEqual([
      [1, 2250],
      [3, 2250],
    ]);
  });

  it("no aplica cuotas anteriores a la tocada", () => {
    const r = repartirAbonoCuota(pagos([0, 0, 0], 100), 100, 2, 150);
    expect(r.ok && r.aplicaciones.map((a) => a.numeroCuota)).toEqual([2, 3]);
  });

  it("si sobra después de toda la contrata, no se aplica nada", () => {
    expect(repartirAbonoCuota(pagos([0, 0], 100), 100, 1, 250)).toEqual({ ok: false, motivo: "sobrante", sobrante: 50 });
  });
});
