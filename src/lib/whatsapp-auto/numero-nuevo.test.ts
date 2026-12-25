import { describe, expect, it } from "vitest";
import { esNumeroNuevo, espaciadoFelicitacionMs } from "./reglas";

const MIN = 60_000;
const DIA = 24 * 60 * MIN;
const ahora = new Date("2026-12-21T20:00:00Z");
const hace = (ms: number) => new Date(ahora.getTime() - ms);

describe("esNumeroNuevo", () => {
  it.each([
    ["recién vinculado", hace(4 * MIN), true],
    ["un instante antes de 7 días", hace(7 * DIA - 1), true],
    ["7 días exactos", hace(7 * DIA), false],
    ["sin registro de vinculación", null, false],
  ])("%s", (_, vinculadaEn, esperado) => {
    expect(esNumeroNuevo(vinculadaEn, ahora)).toBe(esperado);
  });
});

describe("espaciadoFelicitacionMs", () => {
  it("un número nuevo varía la pausa, siempre arriba de los 10 s normales", () => {
    expect(espaciadoFelicitacionMs(hace(DIA), ahora, () => 0)).toBe(22_000);
    expect(espaciadoFelicitacionMs(hace(DIA), ahora, () => 1)).toBe(33_000);
  });
  it("con la revisión de la cola cada 5 s sale una cada 30 segundos en promedio", () => {
    expect(espaciadoFelicitacionMs(hace(DIA), ahora, () => 0.5) + 2_500).toBe(30_000);
  });
  it("los demás siguen a una cada 10 segundos", () => {
    expect(espaciadoFelicitacionMs(hace(30 * DIA), ahora)).toBe(10_000);
    expect(espaciadoFelicitacionMs(null, ahora)).toBe(10_000);
  });
});
